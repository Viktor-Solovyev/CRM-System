import asyncio
import json
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.events import KafkaProducerClient, build_event_envelope
from microservices.shared.health import create_health_router
from microservices.shared.security import CurrentUser, make_auth_dependency, require_permission

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
config = load_config()
database = create_database(config.database_url)
kafka = KafkaProducerClient(config.kafka_bootstrap_servers)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)
_consumer_task: Optional[asyncio.Task] = None


async def _user_events_consumer() -> None:
    if not config.kafka_bootstrap_servers:
        return
    while True:
        consumer = None
        try:
            from aiokafka import AIOKafkaConsumer

            consumer = AIOKafkaConsumer(
                "crm.users.events",
                bootstrap_servers=config.kafka_bootstrap_servers,
                group_id="tasks-service-users-group",
                value_deserializer=lambda v: json.loads(v.decode("utf-8")),
                auto_offset_reset="earliest",
            )
            await consumer.start()
            async for msg in consumer:
                event = msg.value or {}
                if event.get("event_type") == "user_deactivated":
                    payload = event.get("payload") or {}
                    deactivated_id = payload.get("deactivated_user_id")
                    successor_id = payload.get("successor_user_id")
                    if deactivated_id and successor_id:
                        await database.execute(
                            """UPDATE tasks_schema.tasks
                               SET assignee_user_id = CASE WHEN assignee_user_id = :old THEN :succ ELSE assignee_user_id END,
                                   taken_by_user_id = CASE WHEN taken_by_user_id = :old THEN :succ ELSE taken_by_user_id END,
                                   updated_at = now()
                               WHERE status <> 'done'
                                 AND (assignee_user_id = :old OR taken_by_user_id = :old)""",
                            {"succ": successor_id, "old": deactivated_id},
                        )
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[tasks_service] Kafka consumer error: {exc}")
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
    await kafka.start()
    _consumer_task = asyncio.create_task(_user_events_consumer())
    yield
    if _consumer_task:
        _consumer_task.cancel()
    await kafka.stop()
    await database.disconnect()


app = FastAPI(
    title="CRM Tasks & Boards Service",
    lifespan=lifespan,
    docs_url="/docs" if config.expose_docs else None,
    redoc_url="/redoc" if config.expose_docs else None,
    openapi_url="/openapi.json" if config.expose_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(create_health_router(database, "tasks-service"))


class BoardCreate(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    description: str = Field(default="", max_length=1000)
    scope_type: str = Field(default="team")
    department_id: Optional[str] = None
    member_ids: List[str] = Field(default_factory=list)


class BoardMembersUpdate(BaseModel):
    member_ids: List[str]


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=3000)
    priority: str = Field(default="Средний", max_length=20)
    deadline_at: Optional[datetime] = None
    deal_id: Optional[str] = None
    board_id: Optional[str] = None
    column_id: Optional[str] = None
    assignee_user_id: Optional[str] = None
    assignee_role_id: Optional[str] = None


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = Field(default=None, max_length=3000)
    status: Optional[str] = None
    priority: Optional[str] = Field(default=None, max_length=20)
    deadline_at: Optional[datetime] = None
    column_id: Optional[str] = None
    sort_order: Optional[int] = None


@app.get("/api/boards")
async def list_boards(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tasks.view")
    if current_user.can("*"):
        rows = await database.fetch_all("SELECT * FROM tasks_schema.task_boards ORDER BY created_at DESC")
    else:
        rows = await database.fetch_all(
            """SELECT DISTINCT b.*
               FROM tasks_schema.task_boards b
               LEFT JOIN tasks_schema.task_board_members m ON m.board_id = b.board_id
               WHERE b.scope_type = 'company'
                  OR b.creator_id = :uid
                  OR m.user_id = :uid
               ORDER BY b.created_at DESC""",
            {"uid": current_user.user_id},
        )
    cols = await database.fetch_all("SELECT * FROM tasks_schema.task_board_columns ORDER BY position")
    cols_by_board: Dict[str, List[Dict[str, Any]]] = {}
    for col in cols:
        cols_by_board.setdefault(str(col["board_id"]), []).append(dict(col))
    items = []
    for r in rows:
        d = dict(r)
        d["columns"] = cols_by_board.get(str(r["board_id"]), [])
        items.append(d)
    return {"items": items}


@app.post("/api/boards", status_code=201)
async def create_board(body: BoardCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tasks.create")
    if body.scope_type not in ("company", "department", "team"):
        raise HTTPException(status_code=400, detail="Неверный scope_type")
    board_id = str(uuid.uuid4())
    async with database.transaction():
        await database.execute(
            """INSERT INTO tasks_schema.task_boards (board_id, name, description, scope_type, department_id, creator_id)
               VALUES (:bid, :name, :desc, :scope, :did, :cid)""",
            {
                "bid": board_id,
                "name": body.name.strip(),
                "desc": body.description.strip(),
                "scope": body.scope_type,
                "did": body.department_id,
                "cid": current_user.user_id,
            },
        )
        members = set(body.member_ids) | {current_user.user_id}
        for uid in members:
            await database.execute(
                "INSERT INTO tasks_schema.task_board_members (board_id, user_id) VALUES (:bid, :uid) ON CONFLICT DO NOTHING",
                {"bid": board_id, "uid": uid},
            )
        for pos, cname in enumerate(("К выполнению", "В работе", "Готово"), start=1):
            await database.execute(
                """INSERT INTO tasks_schema.task_board_columns (column_id, board_id, name, position)
                   VALUES (:col_id, :bid, :name, :pos)""",
                {"col_id": str(uuid.uuid4()), "bid": board_id, "name": cname, "pos": pos},
            )
    return {"board_id": board_id, "name": body.name.strip()}


@app.put("/api/boards/{board_id}/members")
async def update_board_members(board_id: str, body: BoardMembersUpdate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tasks.create")
    async with database.transaction():
        await database.execute("DELETE FROM tasks_schema.task_board_members WHERE board_id = :bid", {"bid": board_id})
        for uid in set(body.member_ids):
            await database.execute(
                "INSERT INTO tasks_schema.task_board_members (board_id, user_id) VALUES (:bid, :uid) ON CONFLICT DO NOTHING",
                {"bid": board_id, "uid": uid},
            )
    return {"board_id": board_id, "member_ids": list(set(body.member_ids))}


@app.get("/api/tasks")
async def list_tasks(
    scope: str = Query(default="my"),
    board_id: Optional[str] = None,
    deal_id: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "tasks.view")
    clauses = ["1=1"]
    params: Dict[str, Any] = {"uid": current_user.user_id, "limit": limit, "offset": offset}

    if board_id:
        clauses.append("board_id = :bid")
        params["bid"] = board_id
    elif deal_id:
        clauses.append("deal_id = :did")
        params["did"] = deal_id
    elif scope == "my":
        clauses.append("(assignee_user_id = :uid OR taken_by_user_id = :uid)")
    elif scope == "created":
        clauses.append("creator_id = :uid")
    elif scope == "role":
        if current_user.role_ids:
            role_placeholders = ", ".join(f":r{i}" for i in range(len(current_user.role_ids)))
            for i, rid in enumerate(current_user.role_ids):
                params[f"r{i}"] = rid
            clauses.append(f"(assignee_role_id IN ({role_placeholders}) AND taken_by_user_id IS NULL)")
        else:
            return {"items": []}

    if status:
        clauses.append("status = :status")
        params["status"] = status

    rows = await database.fetch_all(
        f"""SELECT * FROM tasks_schema.tasks
            WHERE {' AND '.join(clauses)}
            ORDER BY (status = 'done') ASC, deadline_at ASC NULLS LAST, created_at DESC
            LIMIT :limit OFFSET :offset""",
        params,
    )
    return {"items": [dict(r) for r in rows]}


@app.post("/api/tasks", status_code=201)
async def create_task(body: TaskCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tasks.create")
    task_id = str(uuid.uuid4())
    assignee_user_id = body.assignee_user_id
    if not assignee_user_id and not body.assignee_role_id:
        assignee_user_id = current_user.user_id

    await database.execute(
        """INSERT INTO tasks_schema.tasks (
               task_id, title, description, priority, deadline_at, deal_id,
               board_id, column_id, creator_id, assignee_user_id, assignee_role_id
           ) VALUES (
               :tid, :title, :desc, :priority, :deadline, :did,
               :bid, :col_id, :cid, :auid, :arid
           )""",
        {
            "tid": task_id,
            "title": body.title.strip(),
            "desc": body.description.strip(),
            "priority": body.priority,
            "deadline": body.deadline_at,
            "did": body.deal_id,
            "bid": body.board_id,
            "col_id": body.column_id,
            "cid": current_user.user_id,
            "auid": assignee_user_id,
            "arid": body.assignee_role_id,
        },
    )
    await kafka.publish(
        "crm.tasks.events",
        build_event_envelope(
            event_type="task_created",
            entity_type="task",
            entity_id=task_id,
            actor_id=current_user.user_id,
            payload={
                "task_id": task_id,
                "title": body.title.strip(),
                "deal_id": body.deal_id,
                "board_id": body.board_id,
                "assignee_role_id": body.assignee_role_id,
                "actor_name": current_user.full_name,
            },
        ),
        key=task_id,
    )
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    return dict(row)


@app.post("/api/tasks/{task_id}/claim")
async def claim_role_task(task_id: str, current_user: CurrentUser = Depends(get_current_user)):
    """Атомарное взятие задачи, назначенной на авторскую роль."""
    require_permission(current_user, "tasks.view")
    task = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not task:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    if not task["assignee_role_id"]:
        raise HTTPException(status_code=400, detail="Задача не назначена на роль")
    if not current_user.can("*") and str(task["assignee_role_id"]) not in current_user.role_ids:
        raise HTTPException(status_code=403, detail="У вас нет требуемой роли для этой задачи")

    claimed = await database.fetch_one(
        """UPDATE tasks_schema.tasks
           SET taken_by_user_id = :uid, status = 'in_progress', updated_at = now()
           WHERE task_id = :tid AND taken_by_user_id IS NULL
           RETURNING *""",
        {"uid": current_user.user_id, "tid": task_id},
    )
    if not claimed:
        raise HTTPException(status_code=409, detail="Задачу уже взял в работу другой сотрудник")

    await kafka.publish(
        "crm.tasks.events",
        build_event_envelope(
            event_type="task_claimed",
            entity_type="task",
            entity_id=task_id,
            actor_id=current_user.user_id,
            payload={"task_id": task_id, "title": claimed["title"], "actor_name": current_user.full_name},
        ),
        key=task_id,
    )
    return dict(claimed)


@app.patch("/api/tasks/{task_id}")
async def update_task(task_id: str, body: TaskUpdate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tasks.view")
    if body.status is not None and body.status not in ("open", "in_progress", "done"):
        raise HTTPException(status_code=400, detail="Недопустимый статус задачи")
    updates = []
    params: Dict[str, Any] = {"tid": task_id}
    for k, v in body.model_dump(exclude_unset=True).items():
        updates.append(f"{k} = :{k}")
        params[k] = v.strip() if isinstance(v, str) else v
    if updates:
        await database.execute(
            f"UPDATE tasks_schema.tasks SET {', '.join(updates)}, updated_at = now() WHERE task_id = :tid",
            params,
        )
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return dict(row)


@app.delete("/api/tasks/{task_id}")
async def delete_task(task_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "tasks.create")
    await database.execute("DELETE FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    return {"status": "deleted"}
