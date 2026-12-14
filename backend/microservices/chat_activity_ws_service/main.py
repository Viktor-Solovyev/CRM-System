import asyncio
import json
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.health import create_health_router
from microservices.shared.security import CurrentUser, decode_access_token, make_auth_dependency

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
config = load_config()
database = create_database(config.database_url)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)
_consumer_task: Optional[asyncio.Task] = None


class ConnectionManager:
    """Хранит WebSocket-сессии пользователей и подписки на комнаты (deal:<id>, task:<id>, pipeline:<id>)."""

    def __init__(self) -> None:
        self.user_sockets: Dict[str, Set[WebSocket]] = {}
        self.room_sockets: Dict[str, Set[WebSocket]] = {}
        self.socket_rooms: Dict[WebSocket, Set[str]] = {}

    async def connect(self, websocket: WebSocket, user_id: str) -> None:
        await websocket.accept()
        self.user_sockets.setdefault(user_id, set()).add(websocket)
        self.socket_rooms[websocket] = set()

    def disconnect(self, websocket: WebSocket, user_id: str) -> None:
        if user_id in self.user_sockets:
            self.user_sockets[user_id].discard(websocket)
            if not self.user_sockets[user_id]:
                del self.user_sockets[user_id]
        for room in self.socket_rooms.pop(websocket, set()):
            if room in self.room_sockets:
                self.room_sockets[room].discard(websocket)
                if not self.room_sockets[room]:
                    del self.room_sockets[room]

    def subscribe(self, websocket: WebSocket, room: str) -> None:
        self.room_sockets.setdefault(room, set()).add(websocket)
        self.socket_rooms.setdefault(websocket, set()).add(room)

    async def send_to_user(self, user_id: str, message: Dict[str, Any]) -> None:
        for ws in list(self.user_sockets.get(user_id, set())):
            try:
                await ws.send_json(message)
            except Exception:
                pass

    async def send_to_room(self, room: str, message: Dict[str, Any]) -> None:
        for ws in list(self.room_sockets.get(room, set())):
            try:
                await ws.send_json(message)
            except Exception:
                pass


manager = ConnectionManager()


async def _kafka_consumer_loop() -> None:
    if not config.kafka_bootstrap_servers:
        return
    while True:
        consumer = None
        try:
            from aiokafka import AIOKafkaConsumer

            consumer = AIOKafkaConsumer(
                "crm.deals.events",
                "crm.contacts.events",
                "crm.tasks.events",
                "crm.users.events",
                bootstrap_servers=config.kafka_bootstrap_servers,
                group_id="chat-activity-ws-group",
                value_deserializer=lambda v: json.loads(v.decode("utf-8")),
                auto_offset_reset="earliest",
            )
            await consumer.start()
            async for msg in consumer:
                event = msg.value or {}
                event_id = event.get("event_id")
                entity_type = event.get("entity_type")
                entity_id = event.get("entity_id")
                event_type = event.get("event_type")
                payload = event.get("payload") or {}
                actor_id = event.get("actor_id")
                if not event_id or not entity_type or not entity_id or not event_type:
                    continue

                await database.execute(
                    """INSERT INTO activity_schema.activities (event_id, entity_type, entity_id, event_type, payload, author_id)
                       VALUES (:eid, :etype, :ent_id, :evtype, CAST(:payload AS jsonb), :aid)
                       ON CONFLICT (event_id) DO NOTHING""",
                    {
                        "eid": event_id,
                        "etype": entity_type,
                        "ent_id": entity_id,
                        "evtype": event_type,
                        "payload": json.dumps(payload),
                        "aid": actor_id,
                    },
                )

                if entity_type == "deal":
                    await manager.send_to_room(f"deal:{entity_id}", {"type": "activity", "event": event})
                    pid = payload.get("pipeline_id")
                    if pid:
                        await manager.send_to_room(f"pipeline:{pid}", {"type": "deal_event", "event": event})
                elif entity_type == "task":
                    await manager.send_to_room(f"task:{entity_id}", {"type": "task_event", "event": event})
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[chat_activity_ws_service] Kafka consumer error: {exc}")
            await asyncio.sleep(5)
        finally:
            if consumer is not None:
                try:
                    await consumer.stop()
                except Exception:
                    pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _consumer_task
    await database.connect()
    await apply_schema_file(database, SCHEMA_PATH)
    _consumer_task = asyncio.create_task(_kafka_consumer_loop())
    yield
    if _consumer_task:
        _consumer_task.cancel()
    await database.disconnect()


app = FastAPI(
    title="CRM Chat, Activity & WebSocket Service",
    lifespan=lifespan,
    docs_url="/docs" if config.expose_docs else None,
    redoc_url="/redoc" if config.expose_docs else None,
    openapi_url="/openapi.json" if config.expose_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(create_health_router(database, "chat-activity-ws-service"))


class MessageCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)
    mention_user_ids: List[str] = Field(default_factory=list)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = Query(default=None)):
    payload = decode_access_token(token, config.jwt_secret_key, config.jwt_algorithm) if token else None
    if not payload or not payload.get("sub"):
        await websocket.close(code=1008)
        return

    user_id = str(payload["sub"])
    await manager.connect(websocket, user_id)
    try:
        while True:
            data = await websocket.receive_json()
            if data.get("action") == "subscribe" and isinstance(data.get("room"), str):
                manager.subscribe(websocket, data["room"][:120])
    except WebSocketDisconnect:
        manager.disconnect(websocket, user_id)
    except Exception:
        manager.disconnect(websocket, user_id)


@app.get("/api/activities")
async def list_activities(
    entity_type: str,
    entity_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    current_user: CurrentUser = Depends(get_current_user),
):
    rows = await database.fetch_all(
        """SELECT activity_id, entity_type, entity_id, event_type, payload, author_id, created_at
           FROM activity_schema.activities
           WHERE entity_type = :etype AND entity_id = :eid
           ORDER BY created_at DESC
           LIMIT :limit""",
        {"etype": entity_type, "eid": entity_id, "limit": limit},
    )
    items = []
    for r in rows:
        d = dict(r)
        if isinstance(d["payload"], str):
            d["payload"] = json.loads(d["payload"])
        items.append(d)
    return {"items": items}


async def _get_or_create_chat_id(entity_type: str, entity_id: str) -> str:
    if entity_type not in ("deal", "task"):
        raise HTTPException(status_code=400, detail="Чат поддерживается только для deal или task")
    col = "deal_id" if entity_type == "deal" else "task_id"
    row = await database.fetch_one(f"SELECT chat_id FROM activity_schema.chats WHERE {col} = :eid", {"eid": entity_id})
    if row:
        return str(row["chat_id"])
    chat_id = str(uuid.uuid4())
    await database.execute(
        f"INSERT INTO activity_schema.chats (chat_id, {col}) VALUES (:cid, :eid) ON CONFLICT DO NOTHING",
        {"cid": chat_id, "eid": entity_id},
    )
    created = await database.fetch_one(f"SELECT chat_id FROM activity_schema.chats WHERE {col} = :eid", {"eid": entity_id})
    return str(created["chat_id"])


@app.get("/api/chats/{entity_type}/{entity_id}/messages")
async def list_chat_messages(
    entity_type: str,
    entity_id: str,
    limit: int = Query(default=100, ge=1, le=100),
    current_user: CurrentUser = Depends(get_current_user),
):
    chat_id = await _get_or_create_chat_id(entity_type, entity_id)
    rows = await database.fetch_all(
        """SELECT message_id, chat_id, author_id, author_name, body, mentions, created_at
           FROM activity_schema.chat_messages
           WHERE chat_id = :cid
           ORDER BY created_at ASC
           LIMIT :limit""",
        {"cid": chat_id, "limit": limit},
    )
    return {"chat_id": chat_id, "items": [dict(r) for r in rows]}


@app.post("/api/chats/{entity_type}/{entity_id}/messages", status_code=201)
async def post_chat_message(
    entity_type: str,
    entity_id: str,
    body: MessageCreate,
    current_user: CurrentUser = Depends(get_current_user),
):
    chat_id = await _get_or_create_chat_id(entity_type, entity_id)
    msg_id = str(uuid.uuid4())
    await database.execute(
        """INSERT INTO activity_schema.chat_messages (message_id, chat_id, author_id, author_name, body, mentions)
           VALUES (:mid, :cid, :aid, :aname, :body, CAST(:mentions AS jsonb))""",
        {
            "mid": msg_id,
            "cid": chat_id,
            "aid": current_user.user_id,
            "aname": current_user.full_name,
            "body": body.body.strip(),
            "mentions": json.dumps(body.mention_user_ids),
        },
    )
    row = await database.fetch_one("SELECT * FROM activity_schema.chat_messages WHERE message_id = :mid", {"mid": msg_id})
    msg_data = dict(row)

    await manager.send_to_room(
        f"{entity_type}:{entity_id}",
        {"type": "chat_message", "entity_type": entity_type, "entity_id": entity_id, "message": msg_data},
    )

    for uid in set(body.mention_user_ids):
        if uid == current_user.user_id:
            continue
        nid = str(uuid.uuid4())
        title = f"{current_user.full_name} упомянул вас в чате"
        payload = {"entity_type": entity_type, "entity_id": entity_id, "message_id": msg_id}
        await database.execute(
            """INSERT INTO activity_schema.notifications (notification_id, user_id, kind, title, payload)
               VALUES (:nid, :uid, 'mention', :title, CAST(:payload AS jsonb))""",
            {"nid": nid, "uid": uid, "title": title, "payload": json.dumps(payload)},
        )
        await manager.send_to_user(uid, {"type": "notification", "notification_id": nid, "title": title, "payload": payload})

    return msg_data


@app.get("/api/notifications")
async def list_notifications(current_user: CurrentUser = Depends(get_current_user)):
    rows = await database.fetch_all(
        """SELECT notification_id, kind, title, payload, is_read, created_at
           FROM activity_schema.notifications
           WHERE user_id = :uid
           ORDER BY created_at DESC
           LIMIT 50""",
        {"uid": current_user.user_id},
    )
    return {"items": [dict(r) for r in rows]}


@app.post("/api/notifications/{notification_id}/read")
async def mark_notification_read(notification_id: str, current_user: CurrentUser = Depends(get_current_user)):
    await database.execute(
        "UPDATE activity_schema.notifications SET is_read = TRUE WHERE notification_id = :nid AND user_id = :uid",
        {"nid": notification_id, "uid": current_user.user_id},
    )
    return {"status": "read"}
