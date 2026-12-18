import asyncio
import json
import os
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.health import create_health_router
from microservices.shared.security import CurrentUser, decode_access_token, make_auth_dependency

from . import messenger

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
AUTH_SERVICE_URL = os.getenv("AUTH_SERVICE_URL", "http://auth-service:8000").strip()
DEALS_SERVICE_URL = os.getenv("DEALS_SERVICE_URL", "http://deals-service:8000").strip()
TASKS_SERVICE_URL = os.getenv("TASKS_SERVICE_URL", "http://tasks-service:8000").strip()

config = load_config()
database = create_database(config.database_url)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)
_consumer_task: Optional[asyncio.Task] = None


def _to_json_dict(val: Any) -> Dict[str, Any]:
    if isinstance(val, dict):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _to_json_list(val: Any) -> List[Any]:
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


def _serialize_dt(val: Any) -> Any:
    return val.isoformat() if isinstance(val, datetime) else val


def serialize_chat_message(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["message_id"] = str(d["message_id"])
    d["chat_id"] = str(d["chat_id"])
    d["author_id"] = str(d["author_id"])
    d["mentions"] = [str(m) for m in _to_json_list(d.get("mentions"))]
    d["created_at"] = _serialize_dt(d.get("created_at"))
    return d


def serialize_notification(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["notification_id"] = str(d["notification_id"])
    if d.get("user_id") is not None:
        d["user_id"] = str(d["user_id"])
    d["payload"] = _to_json_dict(d.get("payload"))
    d["created_at"] = _serialize_dt(d.get("created_at"))
    return d


def serialize_activity(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["activity_id"] = str(d["activity_id"])
    d["entity_id"] = str(d["entity_id"])
    if d.get("author_id") is not None:
        d["author_id"] = str(d["author_id"])
    d["payload"] = _to_json_dict(d.get("payload"))
    d["created_at"] = _serialize_dt(d.get("created_at"))
    return d


class ConnectionManager:
    """Хранит WebSocket-сессии пользователей и подписки на комнаты."""

    def __init__(self) -> None:
        self.user_sockets: Dict[str, Set[WebSocket]] = {}
        self.room_sockets: Dict[str, Set[WebSocket]] = {}
        self.socket_rooms: Dict[WebSocket, Set[str]] = {}
        self.socket_users: Dict[WebSocket, str] = {}

    async def connect(self, websocket: WebSocket, user_id: str) -> None:
        await websocket.accept()
        self.user_sockets.setdefault(user_id, set()).add(websocket)
        self.socket_rooms[websocket] = set()
        self.socket_users[websocket] = user_id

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
        self.socket_users.pop(websocket, None)

    def subscribe(self, websocket: WebSocket, room: str) -> None:
        self.room_sockets.setdefault(room, set()).add(websocket)
        self.socket_rooms.setdefault(websocket, set()).add(room)

    async def _safe_send(self, ws: WebSocket, message: Dict[str, Any], target_label: str) -> None:
        try:
            normalized = json.loads(json.dumps(message, default=str))
            await ws.send_json(normalized)
        except Exception as exc:
            print(f"[chat_activity_ws_service] WebSocket send failed ({target_label}): {exc}")
            uid = self.socket_users.get(ws)
            if uid:
                self.disconnect(ws, uid)

    async def send_to_user(self, user_id: str, message: Dict[str, Any]) -> None:
        for ws in list(self.user_sockets.get(user_id, set())):
            await self._safe_send(ws, message, f"user:{user_id}")

    async def send_to_room(self, room: str, message: Dict[str, Any]) -> None:
        for ws in list(self.room_sockets.get(room, set())):
            await self._safe_send(ws, message, room)

    async def close_user(self, user_id: str) -> None:
        for ws in list(self.user_sockets.get(user_id, set())):
            try:
                await ws.close(code=1008)
            except (RuntimeError, OSError, WebSocketDisconnect):
                pass
            finally:
                self.disconnect(ws, user_id)


manager = ConnectionManager()


async def _auth_json(path: str, authorization: Optional[str]) -> dict:
    if not authorization:
        raise HTTPException(status_code=401, detail="Требуется авторизация")
    if not AUTH_SERVICE_URL:
        raise HTTPException(status_code=503, detail="Сервис сотрудников недоступен")
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(f"{AUTH_SERVICE_URL}{path}", headers={"Authorization": authorization})
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Сервис сотрудников недоступен") from None
    if response.status_code in (401, 403):
        raise HTTPException(status_code=401, detail="Сессия недействительна")
    if response.status_code != 200:
        raise HTTPException(status_code=503, detail="Сервис сотрудников недоступен")
    return response.json()


async def _active_room(chat_id: str, user_id: str, authorization: Optional[str]) -> dict:
    await _auth_json("/api/auth/me", authorization)
    return await messenger.require_room(database, chat_id, user_id)


async def _verify_token_active(token: str) -> Optional[Dict[str, Any]]:
    payload = decode_access_token(token, config.jwt_secret_key, config.jwt_algorithm)
    if not payload or not payload.get("sub"):
        return None
    if AUTH_SERVICE_URL:
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(
                    f"{AUTH_SERVICE_URL}/api/auth/me",
                    headers={"Authorization": f"Bearer {token}"},
                )
            if resp.status_code != 200:
                return None
        except httpx.HTTPError:
            pass
    return payload


async def _authorize_entity_access(entity_type: str, entity_id: str, authorization: Optional[str]) -> Tuple[bool, int, str]:
    try:
        uuid.UUID(entity_id)
    except ValueError:
        return False, 404, "Объект не найден"

    if entity_type == "deal":
        if not DEALS_SERVICE_URL or not authorization:
            return True, 200, ""
        url = f"{DEALS_SERVICE_URL}/api/deals/{entity_id}"
    elif entity_type == "task":
        if not TASKS_SERVICE_URL or not authorization:
            return True, 200, ""
        url = f"{TASKS_SERVICE_URL}/api/tasks/{entity_id}"
    elif entity_type == "pipeline":
        if not DEALS_SERVICE_URL or not authorization:
            return True, 200, ""
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(
                    f"{DEALS_SERVICE_URL}/api/pipelines",
                    headers={"Authorization": authorization},
                )
            if resp.status_code != 200:
                return False, resp.status_code, "Нет доступа к воронке"
            items = resp.json().get("items") or []
            if not any(str(p.get("pipeline_id")) == entity_id for p in items):
                return False, 404, "Воронка не найдена"
            return True, 200, ""
        except httpx.HTTPError:
            return False, 503, "Сервис сделок недоступен"
    else:
        return False, 400, "Неподдерживаемый тип сущности"

    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(url, headers={"Authorization": authorization})
    except httpx.HTTPError:
        return False, 503, "Сервис-владелец временно недоступен"

    if resp.status_code == 200:
        return True, 200, ""
    if resp.status_code == 404:
        return False, 404, "Объект не найден"
    if resp.status_code == 403:
        return False, 403, "Нет доступа к объекту"
    if resp.status_code == 401:
        return False, 401, "Требуется авторизация"
    return False, 502, "Ошибка проверки доступа"


async def _ensure_entity_access(entity_type: str, entity_id: str, authorization: Optional[str]) -> None:
    allowed, status_code, detail = await _authorize_entity_access(entity_type, entity_id, authorization)
    if not allowed:
        raise HTTPException(status_code=status_code, detail=detail)


async def _filter_accessible_mention_users(
    entity_type: str,
    entity_id: str,
    candidate_ids: List[str],
    sender_id: str,
    authorization: Optional[str],
) -> List[str]:
    clean_ids = [uid for uid in dict.fromkeys(candidate_ids) if uid and uid != sender_id]
    if not clean_ids or not AUTH_SERVICE_URL or not authorization:
        return clean_ids

    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            users_resp = await client.get(
                f"{AUTH_SERVICE_URL}/api/users",
                headers={"Authorization": authorization},
            )
            if users_resp.status_code != 200:
                return clean_ids
            users_by_id = {u["user_id"]: u for u in (users_resp.json().get("items") or [])}

            allowed_ids: List[str] = []
            for uid in clean_ids:
                u = users_by_id.get(uid)
                if not u or not u.get("is_active", False):
                    continue
                perms = u.get("permissions") or {}
                if entity_type == "deal" and not (
                    perms.get("*")
                    or perms.get("pipelines.view")
                    or perms.get("deals.view_all")
                    or perms.get("deals.view_department")
                    or perms.get("deals.view_subdepartments")
                    or perms.get("deals.work_own")
                ):
                    continue
                if entity_type == "task" and TASKS_SERVICE_URL:
                    acc = await client.get(
                        f"{TASKS_SERVICE_URL}/api/tasks/{entity_id}/access/{uid}",
                        headers={"Authorization": authorization},
                    )
                    if acc.status_code == 200 and not acc.json().get("allowed", False):
                        continue
                allowed_ids.append(uid)
            return allowed_ids
    except httpx.HTTPError:
        return clean_ids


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
                    bid = payload.get("board_id")
                    if bid:
                        await manager.send_to_room(f"board:{bid}", {"type": "board_event", "event": event})
                elif entity_type == "board" and event_type == "board_invite_created":
                    target_uid = payload.get("target_user_id")
                    board_name = payload.get("board_name") or "доску"
                    actor_name = payload.get("actor_name") or "Коллега"
                    if target_uid:
                        nid = str(uuid.uuid4())
                        ntitle = f"{actor_name} пригласил вас на доску «{board_name}»"[:255]
                        npayload = {"entity_type": "board", "entity_id": str(entity_id)}
                        await database.execute(
                            """INSERT INTO activity_schema.notifications (notification_id, user_id, kind, title, payload)
                               VALUES (:nid, :uid, 'board_invite', :title, CAST(:payload AS jsonb))""",
                            {"nid": nid, "uid": str(target_uid), "title": ntitle, "payload": json.dumps(npayload)},
                        )
                        await manager.send_to_user(
                            str(target_uid),
                            {"type": "notification", "notification_id": nid, "title": ntitle, "payload": npayload},
                        )
                elif event_type == "user_deactivated":
                    await manager.close_user(str(entity_id))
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
    payload = await _verify_token_active(token) if token else None
    if not payload or not payload.get("sub"):
        await websocket.close(code=1008)
        return

    user_id = str(payload["sub"])
    auth_header = f"Bearer {token}"
    await manager.connect(websocket, user_id)
    try:
        while True:
            data = await websocket.receive_json()
            if data.get("action") == "subscribe" and isinstance(data.get("room"), str):
                room = data["room"][:120]
                if ":" not in room:
                    await manager._safe_send(websocket, {"type": "error", "detail": "Неверный формат комнаты", "room": room}, room)
                    continue
                room_type, room_entity_id = room.split(":", 1)
                if room_type == "room":
                    try:
                        await _active_room(room_entity_id, user_id, auth_header)
                        room = f"room:{uuid.UUID(room_entity_id)}"
                    except HTTPException as failure:
                        await manager._safe_send(websocket, {"type": "error", "detail": failure.detail, "room": room}, room)
                        continue
                else:
                    allowed, _code, detail = await _authorize_entity_access(room_type, room_entity_id, auth_header)
                    if not allowed:
                        await manager._safe_send(websocket, {"type": "error", "detail": detail, "room": room}, room)
                        continue
                manager.subscribe(websocket, room)
    except WebSocketDisconnect:
        manager.disconnect(websocket, user_id)
    except Exception as exc:
        print(f"[chat_activity_ws_service] WebSocket session closed ({user_id}): {exc}")
        manager.disconnect(websocket, user_id)


@app.get("/api/activities")
async def list_activities(
    entity_type: str,
    entity_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    if entity_type in ("deal", "task"):
        await _ensure_entity_access(entity_type, entity_id, authorization)
    rows = await database.fetch_all(
        """SELECT activity_id, entity_type, entity_id, event_type, payload, author_id, created_at
           FROM activity_schema.activities
           WHERE entity_type = :etype AND entity_id = :eid
           ORDER BY created_at DESC
           LIMIT :limit""",
        {"etype": entity_type, "eid": entity_id, "limit": limit},
    )
    return {"items": [serialize_activity(r) for r in rows]}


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


@app.get("/api/chats/messenger")
async def list_messenger_rooms(
    kind: Optional[messenger.RoomKind] = None,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    await _auth_json("/api/auth/me", authorization)
    return {"items": await messenger.list_rooms(database, current_user.user_id, kind)}


@app.post("/api/chats/messenger", status_code=201)
async def create_messenger_room(
    body: messenger.RoomCreate,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    peer_ids = {str(member_id) for member_id in body.member_ids} - {current_user.user_id}
    name = body.name.strip()
    if body.kind == "direct" and len(peer_ids) != 1:
        raise HTTPException(status_code=400, detail="Выберите одного собеседника")
    if body.kind == "group" and (not peer_ids or not name):
        raise HTTPException(status_code=400, detail="Введите название группы и выберите участников")
    users = await _auth_json("/api/users", authorization)
    active_ids = {user["user_id"] for user in users["items"] if user["is_active"]}
    if not peer_ids <= active_ids:
        raise HTTPException(status_code=400, detail="Среди участников есть недоступные сотрудники")

    members = sorted(peer_ids | {current_user.user_id})
    chat_id = await messenger.create_room(database, body.kind, name, members)
    for user_id in members:
        await manager.send_to_user(user_id, {"type": "messenger_updated"})
    return {"chat_id": chat_id, "kind": body.kind}


@app.post("/api/chats/messenger/{chat_id}/read")
async def read_messenger_room(
    chat_id: uuid.UUID,
    body: messenger.RoomRead,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    await _active_room(str(chat_id), current_user.user_id, authorization)
    if await messenger.mark_room_read(database, chat_id, current_user.user_id, body.message_id):
        await manager.send_to_user(current_user.user_id, {"type": "notification"})
    return {"status": "read"}


@app.get("/api/chats/{entity_type}/{entity_id}/messages")
async def list_chat_messages(
    entity_type: str,
    entity_id: str,
    limit: int = Query(default=100, ge=1, le=100),
    before: Optional[uuid.UUID] = Query(default=None),
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    if entity_type == "room":
        await _active_room(entity_id, current_user.user_id, authorization)
        chat_id = str(uuid.UUID(entity_id))
    else:
        await _ensure_entity_access(entity_type, entity_id, authorization)
        chat_id = await _get_or_create_chat_id(entity_type, entity_id)
    rows = await database.fetch_all(
        """SELECT message_id, chat_id, author_id, author_name, body, mentions, created_at
           FROM activity_schema.chat_messages
           WHERE chat_id = :cid
             AND (CAST(:before AS UUID) IS NULL OR (created_at, message_id) < (
                 SELECT created_at, message_id FROM activity_schema.chat_messages
                 WHERE chat_id = :cid AND message_id = :before
             ))
           ORDER BY created_at DESC, message_id DESC
           LIMIT :limit""",
        {"cid": chat_id, "before": before, "limit": limit + 1},
    )
    return {"chat_id": chat_id, "items": [serialize_chat_message(r) for r in reversed(rows[:limit])], "has_more": len(rows) > limit}


@app.post("/api/chats/{entity_type}/{entity_id}/messages", status_code=201)
async def post_chat_message(
    entity_type: str,
    entity_id: str,
    body: MessageCreate,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    message = body.body.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Введите сообщение")
    room = None
    if entity_type == "room":
        room = await _active_room(entity_id, current_user.user_id, authorization)
        chat_id = entity_id = str(uuid.UUID(entity_id))
        recipients = [uid for uid in room["member_ids"] if uid != current_user.user_id]
        allowed_mentions = sorted(set(body.mention_user_ids).intersection(recipients))
    else:
        await _ensure_entity_access(entity_type, entity_id, authorization)
        chat_id = await _get_or_create_chat_id(entity_type, entity_id)
        allowed_mentions = await _filter_accessible_mention_users(
            entity_type, entity_id, body.mention_user_ids, current_user.user_id, authorization
        )
        recipients = allowed_mentions

    notification_kind = "room_message" if room else "mention"
    msg_id = str(uuid.uuid4())
    payload = {"entity_type": entity_type, "entity_id": entity_id, "message_id": msg_id}
    notification_title = f"{current_user.full_name} упомянул вас в чате"
    if room:
        payload["room_kind"] = room["room_kind"]
        notification_title = f"Сообщение от {current_user.full_name}"
        if room["name"]:
            notification_title += f" · {room['name']}"
    notifications = [
        {"nid": str(uuid.uuid4()), "uid": uid, "kind": notification_kind, "title": notification_title[:255], "payload": json.dumps(payload)}
        for uid in recipients
    ]
    async with database.transaction():
        row = await database.fetch_one(
            """INSERT INTO activity_schema.chat_messages (message_id, chat_id, author_id, author_name, body, mentions)
               VALUES (:mid, :cid, :aid, :aname, :body, CAST(:mentions AS jsonb))
               RETURNING *""",
            {
                "mid": msg_id, "cid": chat_id, "aid": current_user.user_id,
                "aname": current_user.full_name, "body": message, "mentions": json.dumps(allowed_mentions),
            },
        )
        if notifications:
            await database.execute_many(
                """INSERT INTO activity_schema.notifications (notification_id, user_id, kind, title, payload)
                   VALUES (:nid, :uid, :kind, :title, CAST(:payload AS jsonb))""",
                notifications,
            )
    msg_data = serialize_chat_message(row)
    if room:
        await manager.send_to_room(f"room:{chat_id}", {"type": "chat_updated", "entity_type": "room", "entity_id": chat_id})
        await manager.send_to_user(current_user.user_id, {"type": "messenger_updated"})
    else:
        await manager.send_to_room(
            f"{entity_type}:{entity_id}",
            {"type": "chat_message", "entity_type": entity_type, "entity_id": entity_id, "message": msg_data},
        )
    for notification in notifications:
        event = {"type": "notification"}
        if not room:
            event.update(notification_id=notification["nid"], title=notification["title"], payload=payload)
        await manager.send_to_user(notification["uid"], event)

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
    return {"items": [serialize_notification(r) for r in rows]}


@app.post("/api/notifications/{notification_id}/read")
async def mark_notification_read(notification_id: str, current_user: CurrentUser = Depends(get_current_user)):
    await database.execute(
        "UPDATE activity_schema.notifications SET is_read = TRUE WHERE notification_id = :nid AND user_id = :uid",
        {"nid": notification_id, "uid": current_user.user_id},
    )
    return {"status": "read"}
