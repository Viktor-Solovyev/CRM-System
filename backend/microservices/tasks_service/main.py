import asyncio
import json
import os
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.events import KafkaProducerClient, build_event_envelope
from microservices.shared.health import create_health_router
from microservices.shared.security import CurrentUser, make_auth_dependency, require_permission

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
DEALS_SERVICE_URL = os.getenv("DEALS_SERVICE_URL", "http://deals-service:8000").strip()

COLUMN_NAME_TO_STATUS = {
    "К выполнению": "open",
    "В работе": "in_progress",
    "Готово": "done",
}
STATUS_TO_COLUMN_NAME = {v: k for k, v in COLUMN_NAME_TO_STATUS.items()}

config = load_config()
database = create_database(config.database_url)
kafka = KafkaProducerClient(config.kafka_bootstrap_servers)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)
_consumer_task: Optional[asyncio.Task] = None


def _serialize_dt(val: Any) -> Any:
    return val.isoformat() if isinstance(val, datetime) else val


def _serialize_task(row: Any) -> Dict[str, Any]:
    d = dict(row)
    for k in (
        "task_id",
        "deal_id",
        "board_id",
        "column_id",
        "creator_id",
        "assignee_user_id",
        "assignee_role_id",
        "taken_by_user_id",
    ):
        if d.get(k) is not None:
            d[k] = str(d[k])
    for k in ("deadline_at", "created_at", "updated_at"):
        d[k] = _serialize_dt(d.get(k))
    return d


def _serialize_column(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["column_id"] = str(d["column_id"])
    d["board_id"] = str(d["board_id"])
    d["status_code"] = COLUMN_NAME_TO_STATUS.get(d["name"])
    return d


def _serialize_board(row: Any, columns: List[Dict[str, Any]], member_ids: List[str]) -> Dict[str, Any]:
    d = dict(row)
    d["board_id"] = str(d["board_id"])
    if d.get("department_id") is not None:
        d["department_id"] = str(d["department_id"])
    d["creator_id"] = str(d["creator_id"])
    d["created_at"] = _serialize_dt(d.get("created_at"))
    d["columns"] = columns
    d["member_ids"] = member_ids
    return d


async def _get_board_or_404(board_id: str) -> Dict[str, Any]:
    try:
        uuid.UUID(board_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Доска не найдена")
    row = await database.fetch_one("SELECT * FROM tasks_schema.task_boards WHERE board_id = :bid", {"bid": board_id})
    if not row:
        raise HTTPException(status_code=404, detail="Доска не найдена")
    return dict(row)


async def _can_access_board(board: Dict[str, Any], user: CurrentUser) -> bool:
    if user.can("*") or user.can("boards.work"):
        return True
    if board["scope_type"] == "company" or str(board["creator_id"]) == user.user_id:
        return True
    if board["scope_type"] == "department" and board.get("department_id"):
        did = str(board["department_id"])
        if did in user.own_department_ids or (
            (user.can("tasks.view_subdepartments") or user.can("tasks.work_subdepartments"))
            and did in user.subdepartment_ids
        ):
            return True
    member = await database.fetch_one(
        "SELECT 1 FROM tasks_schema.task_board_members WHERE board_id = :bid AND user_id = :uid",
        {"bid": str(board["board_id"]), "uid": user.user_id},
    )
    return member is not None


async def _can_manage_board(board: Dict[str, Any], user: CurrentUser) -> bool:
    return user.can("*") or user.can("boards.work") or (user.can("tasks.work_own") and str(board["creator_id"]) == user.user_id)


async def _verify_deal_access(deal_id: str, authorization: Optional[str]) -> None:
    try:
        uuid.UUID(deal_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Сделка не найдена")
    if not DEALS_SERVICE_URL or not authorization:
        return
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(
                f"{DEALS_SERVICE_URL}/api/deals/{deal_id}",
                headers={"Authorization": authorization},
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Сервис сделок временно недоступен")
    if resp.status_code == 404:
        raise HTTPException(status_code=404, detail="Сделка не найдена")
    if resp.status_code == 403:
        raise HTTPException(status_code=403, detail="Нет доступа к сделке")
    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="Требуется авторизация")
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail="Ошибка проверки доступа к сделке")


def _task_involved_users(task: Dict[str, Any]) -> set[str]:
    return {
        uid
        for uid in (
            str(task["creator_id"]),
            str(task["assignee_user_id"]) if task.get("assignee_user_id") else "",
            str(task["taken_by_user_id"]) if task.get("taken_by_user_id") else "",
        )
        if uid
    }


def _can_work_task(task: Dict[str, Any], user: CurrentUser) -> bool:
    if user.can("*") or user.can("tasks.work_all"):
        return True
    involved = _task_involved_users(task)
    if user.can("tasks.work_own") and user.user_id in involved:
        return True
    if user.can("tasks.work_department") and (involved & user.own_department_user_ids):
        return True
    if user.can("tasks.work_subdepartments") and (involved & user.subdepartment_user_ids):
        return True
    return False


async def _can_access_task(task: Dict[str, Any], user: CurrentUser, authorization: Optional[str]) -> bool:
    if user.can("*") or user.can("tasks.view_all"):
        return True
    involved = _task_involved_users(task)
    if user.user_id in involved:
        return True
    if task.get("assignee_role_id") and task.get("taken_by_user_id") is None:
        if str(task["assignee_role_id"]) in user.role_ids:
            return True
    if user.can("tasks.view_department") and (involved & user.own_department_user_ids):
        return True
    if user.can("tasks.view_subdepartments") and (involved & user.subdepartment_user_ids):
        return True
    if task.get("board_id") and user.can("boards.view"):
        board = await database.fetch_one(
            "SELECT * FROM tasks_schema.task_boards WHERE board_id = :bid",
            {"bid": str(task["board_id"])},
        )
        if board and await _can_access_board(dict(board), user):
            return True
    if task.get("deal_id"):
        try:
            await _verify_deal_access(str(task["deal_id"]), authorization)
            return True
        except HTTPException:
            return False
    return False


async def _process_user_deactivated_event(event: Dict[str, Any]) -> None:
    event_id = event.get("event_id")
    payload = event.get("payload") or {}
    deactivated_id = payload.get("deactivated_user_id")
    successor_id = payload.get("successor_user_id")
    if not event_id or not deactivated_id:
        return
    async with database.transaction():
        inserted = await database.fetch_one(
            """INSERT INTO tasks_schema.processed_events (event_id)
               VALUES (:eid) ON CONFLICT (event_id) DO NOTHING RETURNING event_id""",
            {"eid": event_id},
        )
        if not inserted:
            return
        if successor_id:
            await database.execute(
                """UPDATE tasks_schema.tasks
                   SET assignee_user_id = CASE WHEN assignee_user_id = :old THEN :succ ELSE assignee_user_id END,
                       taken_by_user_id = CASE WHEN taken_by_user_id = :old THEN :succ ELSE taken_by_user_id END,
                       updated_at = now()
                   WHERE status <> 'done'
                     AND (assignee_user_id = :old OR taken_by_user_id = :old)""",
                {"succ": successor_id, "old": deactivated_id},
            )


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
                    await _process_user_deactivated_event(event)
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
    require_permission(current_user, "boards.view")
    if current_user.can("*") or current_user.can("boards.work"):
        rows = await database.fetch_all("SELECT * FROM tasks_schema.task_boards ORDER BY created_at DESC, board_id ASC")
    else:
        clauses = [
            "b.scope_type = 'company'",
            "b.creator_id = :uid",
            "m.user_id = :uid",
        ]
        params: Dict[str, Any] = {"uid": current_user.user_id}
        visible_depts = set(current_user.own_department_ids)
        if current_user.can("tasks.view_subdepartments") or current_user.can("tasks.work_subdepartments"):
            visible_depts |= set(current_user.subdepartment_ids)
        if visible_depts:
            dept_list = sorted(visible_depts)
            dept_placeholders = ", ".join(f":d{i}" for i in range(len(dept_list)))
            for i, did in enumerate(dept_list):
                params[f"d{i}"] = did
            clauses.append(f"(b.scope_type = 'department' AND b.department_id IN ({dept_placeholders}))")
        rows = await database.fetch_all(
            f"""SELECT DISTINCT b.*
                FROM tasks_schema.task_boards b
                LEFT JOIN tasks_schema.task_board_members m ON m.board_id = b.board_id
                WHERE {' OR '.join(clauses)}
                ORDER BY b.created_at DESC, b.board_id ASC""",
            params,
        )

    cols = await database.fetch_all("SELECT * FROM tasks_schema.task_board_columns ORDER BY position ASC, column_id ASC")
    cols_by_board: Dict[str, List[Dict[str, Any]]] = {}
    for col in cols:
        cols_by_board.setdefault(str(col["board_id"]), []).append(_serialize_column(col))

    board_ids = [str(r["board_id"]) for r in rows]
    members_by_board: Dict[str, List[str]] = {bid: [] for bid in board_ids}
    if board_ids:
        mem_params = {f"b{i}": bid for i, bid in enumerate(board_ids)}
        placeholders = ", ".join(f":b{i}" for i in range(len(board_ids)))
        mem_rows = await database.fetch_all(
            f"SELECT board_id, user_id FROM tasks_schema.task_board_members WHERE board_id IN ({placeholders})",
            mem_params,
        )
        for m in mem_rows:
            members_by_board[str(m["board_id"])].append(str(m["user_id"]))

    items = []
    for r in rows:
        bid = str(r["board_id"])
        board_dict = dict(r)
        can_manage = await _can_manage_board(board_dict, current_user)
        items.append(
            _serialize_board(
                board_dict,
                cols_by_board.get(bid, []),
                members_by_board.get(bid, []) if can_manage else [],
            )
        )
    return {"items": items}


@app.post("/api/boards", status_code=201)
async def create_board(body: BoardCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "boards.work")
    if body.scope_type not in ("company", "department", "team"):
        raise HTTPException(status_code=400, detail="Неверный scope_type")
    if body.scope_type == "department" and not body.department_id:
        raise HTTPException(status_code=400, detail="Для доски отдела нужно указать department_id")
    board_id = str(uuid.uuid4())
    members = sorted(set(body.member_ids) | {current_user.user_id})
    async with database.transaction():
        await database.execute(
            """INSERT INTO tasks_schema.task_boards (board_id, name, description, scope_type, department_id, creator_id)
               VALUES (:bid, :name, :desc, :scope, :did, :cid)""",
            {
                "bid": board_id,
                "name": body.name.strip(),
                "desc": body.description.strip(),
                "scope": body.scope_type,
                "did": body.department_id if body.scope_type == "department" else None,
                "cid": current_user.user_id,
            },
        )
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
    return {"board_id": board_id, "name": body.name.strip(), "member_ids": members}


@app.put("/api/boards/{board_id}/members")
async def update_board_members(board_id: str, body: BoardMembersUpdate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "boards.work")
    board = await _get_board_or_404(board_id)
    if not await _can_manage_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав изменять состав этой доски")
    unique_members = sorted(set(body.member_ids))
    async with database.transaction():
        await database.execute("DELETE FROM tasks_schema.task_board_members WHERE board_id = :bid", {"bid": board_id})
        for uid in unique_members:
            await database.execute(
                "INSERT INTO tasks_schema.task_board_members (board_id, user_id) VALUES (:bid, :uid) ON CONFLICT DO NOTHING",
                {"bid": board_id, "uid": uid},
            )
    return {"board_id": board_id, "member_ids": unique_members}


@app.delete("/api/boards/{board_id}")
async def delete_board(board_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "boards.work")
    board = await _get_board_or_404(board_id)
    if not await _can_manage_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав удалить эту доску")
    await database.execute("DELETE FROM tasks_schema.task_boards WHERE board_id = :bid", {"bid": board_id})
    return {"status": "deleted"}


def _scope_users_clause(prefix: str, user_ids: set[str], params: Dict[str, Any]) -> Optional[str]:
    if not user_ids:
        return None
    ordered = sorted(user_ids)
    placeholders = ", ".join(f":{prefix}{i}" for i in range(len(ordered)))
    for i, uid in enumerate(ordered):
        params[f"{prefix}{i}"] = uid
    return f"(creator_id IN ({placeholders}) OR assignee_user_id IN ({placeholders}) OR taken_by_user_id IN ({placeholders}))"


@app.get("/api/tasks")
async def list_tasks(
    scope: Literal["my", "created", "role", "department", "subdepartments", "all"] = Query(default="my"),
    board_id: Optional[str] = None,
    deal_id: Optional[str] = None,
    status: Optional[str] = None,
    q: str = Query(default="", max_length=150),
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    clauses = ["1=1"]
    params: Dict[str, Any] = {"limit": limit, "offset": offset}

    if board_id:
        require_permission(current_user, "boards.view")
        board = await _get_board_or_404(board_id)
        if not await _can_access_board(board, current_user):
            raise HTTPException(status_code=403, detail="Нет доступа к этой доске")
        clauses.append("board_id = :bid")
        params["bid"] = board_id
    elif deal_id:
        await _verify_deal_access(deal_id, authorization)
        clauses.append("deal_id = :did")
        params["did"] = deal_id
    elif scope == "my":
        clauses.append("(assignee_user_id = :uid OR taken_by_user_id = :uid)")
        params["uid"] = current_user.user_id
    elif scope == "created":
        clauses.append("creator_id = :uid")
        params["uid"] = current_user.user_id
    elif scope == "role":
        if not current_user.role_ids:
            return {"items": []}
        role_placeholders = ", ".join(f":r{i}" for i in range(len(current_user.role_ids)))
        for i, rid in enumerate(current_user.role_ids):
            params[f"r{i}"] = rid
        clauses.append(f"(assignee_role_id IN ({role_placeholders}) AND taken_by_user_id IS NULL AND status <> 'done')")
    elif scope == "department":
        require_permission(current_user, "tasks.view_department")
        dept_clause = _scope_users_clause("du", current_user.own_department_user_ids, params)
        if not dept_clause:
            return {"items": []}
        clauses.append(dept_clause)
    elif scope == "subdepartments":
        require_permission(current_user, "tasks.view_subdepartments")
        sub_clause = _scope_users_clause("su", current_user.subdepartment_user_ids, params)
        if not sub_clause:
            return {"items": []}
        clauses.append(sub_clause)
    elif scope == "all":
        require_permission(current_user, "tasks.view_all")

    if status:
        if status not in ("open", "in_progress", "done"):
            raise HTTPException(status_code=422, detail="Недопустимый статус задачи")
        clauses.append("status = :status")
        params["status"] = status

    if q.strip():
        clauses.append("title ILIKE :q")
        params["q"] = f"%{q.strip()}%"

    rows = await database.fetch_all(
        f"""SELECT * FROM tasks_schema.tasks
            WHERE {' AND '.join(clauses)}
            ORDER BY (status = 'done') ASC, deadline_at ASC NULLS LAST, created_at DESC, task_id ASC
            LIMIT :limit OFFSET :offset""",
        params,
    )
    return {"items": [_serialize_task(r) for r in rows]}


@app.get("/api/tasks/{task_id}")
async def get_task(
    task_id: str,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        uuid.UUID(task_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    task = dict(row)
    if not await _can_access_task(task, current_user, authorization):
        raise HTTPException(status_code=403, detail="Нет доступа к задаче")
    return _serialize_task(task)


@app.get("/api/tasks/{task_id}/access/{target_user_id}")
async def check_task_user_access(
    task_id: str,
    target_user_id: str,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Проверка доступа конкретного пользователя к задаче (для фильтрации уведомлений чата)."""
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not row:
        return {"allowed": False}
    task = dict(row)
    if str(task["creator_id"]) == target_user_id or str(task.get("assignee_user_id") or "") == target_user_id or str(task.get("taken_by_user_id") or "") == target_user_id:
        return {"allowed": True}
    if task.get("board_id"):
        board = await database.fetch_one(
            "SELECT * FROM tasks_schema.task_boards WHERE board_id = :bid",
            {"bid": str(task["board_id"])},
        )
        if board:
            if board["scope_type"] == "company" or str(board["creator_id"]) == target_user_id:
                return {"allowed": True}
            member = await database.fetch_one(
                "SELECT 1 FROM tasks_schema.task_board_members WHERE board_id = :bid AND user_id = :uid",
                {"bid": str(task["board_id"]), "uid": target_user_id},
            )
            return {"allowed": member is not None}
    # Для задач без доски или привязанных к сделке — доступ открыт активному сотруднику с правами
    return {"allowed": True}


@app.post("/api/tasks", status_code=201)
async def create_task(
    body: TaskCreate,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "tasks.work_own")
    if body.column_id and not body.board_id:
        raise HTTPException(status_code=400, detail="Нельзя указать column_id без board_id")
    if body.deal_id:
        await _verify_deal_access(body.deal_id, authorization)

    can_assign_any = current_user.can("tasks.assign_other_departments")
    can_subdepts = current_user.can("tasks.work_subdepartments") or current_user.can("tasks.view_subdepartments")
    allowed_assignees = set(current_user.own_department_user_ids) | {current_user.user_id}
    allowed_depts = set(current_user.own_department_ids)
    if can_subdepts:
        allowed_assignees |= set(current_user.subdepartment_user_ids)
        allowed_depts |= set(current_user.subdepartment_ids)

    assignee_user_id = body.assignee_user_id
    if not assignee_user_id and not body.assignee_role_id:
        assignee_user_id = current_user.user_id

    if not can_assign_any:
        if assignee_user_id and assignee_user_id not in allowed_assignees:
            raise HTTPException(
                status_code=403,
                detail="Нет права ставить задачи сотрудникам других отделов (tasks.assign_other_departments)",
            )
        if body.assignee_role_id and body.assignee_role_id not in current_user.role_ids:
            raise HTTPException(
                status_code=403,
                detail="Нет права назначать задачи на роли других отделов (tasks.assign_other_departments)",
            )

    resolved_column_id = body.column_id
    resolved_status = "open"
    if body.board_id:
        require_permission(current_user, "boards.view")
        board = await _get_board_or_404(body.board_id)
        if not await _can_access_board(board, current_user):
            raise HTTPException(status_code=403, detail="Нет доступа к этой доске")
        if (
            not can_assign_any
            and board.get("scope_type") == "department"
            and board.get("department_id")
            and str(board["department_id"]) not in allowed_depts
        ):
            raise HTTPException(
                status_code=403,
                detail="Нет права создавать задачи на доске другого отдела (tasks.assign_other_departments)",
            )
        cols = await database.fetch_all(
            "SELECT * FROM tasks_schema.task_board_columns WHERE board_id = :bid ORDER BY position ASC",
            {"bid": body.board_id},
        )
        if resolved_column_id:
            col_match = next((c for c in cols if str(c["column_id"]) == resolved_column_id), None)
            if not col_match:
                raise HTTPException(status_code=400, detail="Колонка не принадлежит выбранной доске")
            resolved_status = COLUMN_NAME_TO_STATUS.get(col_match["name"], "open")
        elif cols:
            open_col = next((c for c in cols if COLUMN_NAME_TO_STATUS.get(c["name"]) == "open"), cols[0])
            resolved_column_id = str(open_col["column_id"])

    task_id = str(uuid.uuid4())

    await database.execute(
        """INSERT INTO tasks_schema.tasks (
               task_id, title, description, status, priority, deadline_at, deal_id,
               board_id, column_id, creator_id, assignee_user_id, assignee_role_id
           ) VALUES (
               :tid, :title, :desc, :status, :priority, :deadline, :did,
               :bid, :col_id, :cid, :auid, :arid
           )""",
        {
            "tid": task_id,
            "title": body.title.strip(),
            "desc": body.description.strip(),
            "status": resolved_status,
            "priority": body.priority,
            "deadline": body.deadline_at,
            "did": body.deal_id,
            "bid": body.board_id,
            "col_id": resolved_column_id,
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
    return _serialize_task(row)


@app.post("/api/tasks/{task_id}/claim")
async def claim_role_task(
    task_id: str,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Атомарное взятие задачи, назначенной на авторскую роль."""
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    task = dict(row)
    if not task["assignee_role_id"]:
        raise HTTPException(status_code=400, detail="Задача не назначена на роль")
    if not current_user.can("*") and str(task["assignee_role_id"]) not in current_user.role_ids:
        raise HTTPException(status_code=403, detail="У вас нет требуемой роли для этой задачи")
    if not await _can_access_task(task, current_user, authorization):
        raise HTTPException(status_code=403, detail="Нет доступа к задаче")

    in_progress_col_id = None
    if task.get("board_id"):
        col = await database.fetch_one(
            """SELECT column_id FROM tasks_schema.task_board_columns
               WHERE board_id = :bid AND name = :cname""",
            {"bid": str(task["board_id"]), "cname": STATUS_TO_COLUMN_NAME["in_progress"]},
        )
        if col:
            in_progress_col_id = str(col["column_id"])

    claimed = await database.fetch_one(
        """UPDATE tasks_schema.tasks
           SET taken_by_user_id = :uid,
               status = 'in_progress',
               column_id = COALESCE(:col_id, column_id),
               updated_at = now()
           WHERE task_id = :tid AND taken_by_user_id IS NULL AND status <> 'done'
           RETURNING *""",
        {"uid": current_user.user_id, "tid": task_id, "col_id": in_progress_col_id},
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
    return _serialize_task(claimed)


@app.patch("/api/tasks/{task_id}")
async def update_task(
    task_id: str,
    body: TaskUpdate,
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    existing_row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not existing_row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    existing = dict(existing_row)
    if not await _can_access_task(existing, current_user, authorization):
        raise HTTPException(status_code=403, detail="Нет доступа к задаче")

    payload_data = body.model_dump(exclude_unset=True)
    content_fields = {"title", "description", "priority", "deadline_at"}
    is_content_edit = bool(set(payload_data) & content_fields)
    is_assignee = current_user.user_id in (
        str(existing.get("assignee_user_id") or ""),
        str(existing.get("taken_by_user_id") or ""),
    )
    if is_content_edit:
        if not _can_work_task(existing, current_user):
            raise HTTPException(status_code=403, detail="Недостаточно прав для редактирования задачи")
    elif not (_can_work_task(existing, current_user) or is_assignee):
        raise HTTPException(status_code=403, detail="Недостаточно прав для изменения статуса задачи")

    if body.status is not None and body.status not in ("open", "in_progress", "done"):
        raise HTTPException(status_code=400, detail="Недопустимый статус задачи")
    if "column_id" in payload_data and payload_data["column_id"] is not None:
        if not existing.get("board_id"):
            raise HTTPException(status_code=400, detail="Задача не привязана к доске")
        col = await database.fetch_one(
            """SELECT column_id, name FROM tasks_schema.task_board_columns
               WHERE column_id = :cid AND board_id = :bid""",
            {"cid": payload_data["column_id"], "bid": str(existing["board_id"])},
        )
        if not col:
            raise HTTPException(status_code=400, detail="Колонка не принадлежит доске задачи")
        inferred_status = COLUMN_NAME_TO_STATUS.get(col["name"])
        if inferred_status and "status" not in payload_data:
            payload_data["status"] = inferred_status
    elif "status" in payload_data and existing.get("board_id"):
        target_col_name = STATUS_TO_COLUMN_NAME.get(payload_data["status"])
        if target_col_name:
            col = await database.fetch_one(
                """SELECT column_id FROM tasks_schema.task_board_columns
                   WHERE board_id = :bid AND name = :cname""",
                {"bid": str(existing["board_id"]), "cname": target_col_name},
            )
            if col:
                payload_data["column_id"] = str(col["column_id"])

    updates = []
    params: Dict[str, Any] = {"tid": task_id}
    for k, v in payload_data.items():
        updates.append(f"{k} = :{k}")
        params[k] = v.strip() if isinstance(v, str) else v

    if updates:
        await database.execute(
            f"UPDATE tasks_schema.tasks SET {', '.join(updates)}, updated_at = now() WHERE task_id = :tid",
            params,
        )
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    return _serialize_task(row)


@app.delete("/api/tasks/{task_id}")
async def delete_task(task_id: str, current_user: CurrentUser = Depends(get_current_user)):
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    if not _can_work_task(dict(row), current_user):
        raise HTTPException(status_code=403, detail="Недостаточно прав для удаления этой задачи")
    await database.execute("DELETE FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    return {"status": "deleted"}
