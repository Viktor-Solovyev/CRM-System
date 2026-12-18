import asyncio
import json
import os
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.events import KafkaProducerClient, build_event_envelope
from microservices.shared.health import create_health_router
from microservices.shared.security import (
    CurrentUser,
    make_auth_dependency,
    require_any_permission,
    require_permission,
)

from .preview import (
    build_preview_bundle,
    extract_preview_svg,
    normalize_accent_color,
    svg_to_data_uri,
)

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
DEALS_SERVICE_URL = os.getenv("DEALS_SERVICE_URL", "http://deals-service:8000").strip()
AUTH_SERVICE_URL = os.getenv("AUTH_SERVICE_URL", "http://auth-service:8000").strip()
PREVIEW_DEBOUNCE_SECONDS = 15.0

COLUMN_NAME_TO_STATUS = {
    "К выполнению": "open",
    "В работе": "in_progress",
    "На проверке": "review",
    "Готово": "done",
}
STATUS_TO_COLUMN_NAME = {v: k for k, v in COLUMN_NAME_TO_STATUS.items()}
VALID_STATUSES = ("open", "in_progress", "review", "done")
VALID_BOARD_ROLES = ("owner", "editor", "member")

config = load_config()
database = create_database(config.database_url)
kafka = KafkaProducerClient(config.kafka_bootstrap_servers)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)
_consumer_task: Optional[asyncio.Task] = None
_preview_tasks: Dict[str, asyncio.Task] = {}


def _serialize_dt(val: Any) -> Any:
    return val.isoformat() if isinstance(val, datetime) else val


def _is_task_overdue(task: Dict[str, Any]) -> bool:
    if task.get("status") == "done":
        return False
    dl = task.get("deadline_at")
    if not dl:
        return False
    if isinstance(dl, str):
        try:
            dl = datetime.fromisoformat(dl.replace("Z", "+00:00"))
        except ValueError:
            return False
    if isinstance(dl, datetime):
        if dl.tzinfo is None:
            dl = dl.replace(tzinfo=timezone.utc)
        return dl < datetime.now(timezone.utc)
    return False


def _serialize_task(
    row: Any,
    assignee_ids: Optional[List[str]] = None,
    board_meta: Optional[Dict[str, Any]] = None,
    column_name: Optional[str] = None,
) -> Dict[str, Any]:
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
    resolved_assignees = list(assignee_ids or [])
    primary_uid = d.get("taken_by_user_id") or d.get("assignee_user_id")
    if primary_uid and primary_uid not in resolved_assignees:
        resolved_assignees.insert(0, primary_uid)
    d["assignee_ids"] = resolved_assignees
    raw_tags = d.get("tags")
    if isinstance(raw_tags, str):
        try:
            raw_tags = json.loads(raw_tags)
        except json.JSONDecodeError:
            raw_tags = []
    d["tags"] = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else []
    d["is_overdue"] = _is_task_overdue(d)
    d["board_name"] = board_meta.get("name") if board_meta else None
    d["board_accent_color"] = board_meta.get("accent_color") if board_meta else None
    d["column_name"] = column_name
    for k in ("deadline_at", "created_at", "updated_at"):
        d[k] = _serialize_dt(d.get(k))
    return d


def _serialize_column(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["column_id"] = str(d["column_id"])
    d["board_id"] = str(d["board_id"])
    d["status_code"] = COLUMN_NAME_TO_STATUS.get(d["name"])
    return d


def _serialize_board(
    row: Any,
    columns: List[Dict[str, Any]],
    members: List[Dict[str, Any]],
    current_user: CurrentUser,
    *,
    can_manage: bool,
    task_count: int = 0,
    overdue_count: int = 0,
    preview_svg_text: str = "",
) -> Dict[str, Any]:
    d = dict(row)
    board_id = str(d["board_id"])
    creator_id = str(d["creator_id"])
    member_ids = [m["user_id"] for m in members]
    my_entry = next((m for m in members if m["user_id"] == current_user.user_id), None)
    my_role = my_entry["board_role"] if my_entry else ("owner" if creator_id == current_user.user_id else None)
    is_member = my_entry is not None or creator_id == current_user.user_id
    visibility = d.get("visibility") or "public"
    can_invite = can_manage or my_role in ("owner", "editor")
    can_join = visibility == "public" and not is_member and current_user.can("boards.view")

    return {
        "board_id": board_id,
        "name": d["name"],
        "description": d.get("description") or "",
        "scope_type": d.get("scope_type") or "team",
        "visibility": visibility,
        "accent_color": normalize_accent_color(d.get("accent_color")),
        "department_id": str(d["department_id"]) if d.get("department_id") is not None else None,
        "creator_id": creator_id,
        "created_at": _serialize_dt(d.get("created_at")),
        "preview_updated_at": _serialize_dt(d.get("preview_updated_at")),
        "preview_data_uri": svg_to_data_uri(preview_svg_text),
        "preview_url": f"/api/boards/{board_id}/preview.svg",
        "columns": columns,
        "member_ids": member_ids if (can_manage or is_member) else [],
        "members": members if (can_manage or is_member) else [],
        "member_count": len(member_ids),
        "is_member": is_member,
        "my_board_role": my_role,
        "can_manage": can_manage,
        "can_invite": can_invite,
        "can_join": can_join,
        "task_count": task_count,
        "overdue_count": overdue_count,
    }


async def _get_board_or_404(board_id: str) -> Dict[str, Any]:
    try:
        uuid.UUID(board_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Доска не найдена")
    row = await database.fetch_one("SELECT * FROM tasks_schema.task_boards WHERE board_id = :bid", {"bid": board_id})
    if not row:
        raise HTTPException(status_code=404, detail="Доска не найдена")
    return dict(row)


async def _get_board_member_role(board_id: str, user_id: str) -> Optional[str]:
    row = await database.fetch_one(
        "SELECT board_role FROM tasks_schema.task_board_members WHERE board_id = :bid AND user_id = :uid",
        {"bid": board_id, "uid": user_id},
    )
    return str(row["board_role"]) if row else None


async def _can_access_board(board: Dict[str, Any], user: CurrentUser) -> bool:
    if user.can("*"):
        return True
    if str(board["creator_id"]) == user.user_id:
        return True
    role = await _get_board_member_role(str(board["board_id"]), user.user_id)
    if role is not None:
        return True
    if (board.get("visibility") or "public") == "private":
        return False
    if user.can("boards.work") or user.can("boards.view"):
        return True
    return False


async def _can_manage_board(board: Dict[str, Any], user: CurrentUser) -> bool:
    if user.can("*"):
        return True
    visibility = board.get("visibility") or "public"
    if visibility == "public" and user.can("boards.work"):
        return True
    is_creator = str(board["creator_id"]) == user.user_id
    role = await _get_board_member_role(str(board["board_id"]), user.user_id)
    if role == "owner" or (is_creator and user.can("boards.create")):
        return True
    if is_creator and user.can("tasks.work_own"):
        return True
    return False


async def _can_invite_board(board: Dict[str, Any], user: CurrentUser) -> bool:
    if await _can_manage_board(board, user):
        return True
    role = await _get_board_member_role(str(board["board_id"]), user.user_id)
    return role in ("owner", "editor")


async def _can_edit_board_columns(board: Dict[str, Any], user: CurrentUser) -> bool:
    return await _can_invite_board(board, user)


async def _rebuild_board_preview(board_id: str) -> str:
    board_row = await database.fetch_one("SELECT * FROM tasks_schema.task_boards WHERE board_id = :bid", {"bid": board_id})
    if not board_row:
        return ""
    board = dict(board_row)
    col_rows = await database.fetch_all(
        "SELECT * FROM tasks_schema.task_board_columns WHERE board_id = :bid ORDER BY position ASC, column_id ASC",
        {"bid": board_id},
    )
    columns = [_serialize_column(c) for c in col_rows]
    task_rows = await database.fetch_all(
        """SELECT * FROM tasks_schema.tasks
           WHERE board_id = :bid
           ORDER BY sort_order ASC, created_at DESC""",
        {"bid": board_id},
    )
    tasks_dicts = [dict(r) for r in task_rows]
    tids = [str(t["task_id"]) for t in tasks_dicts]
    assignees_map = await _fetch_task_assignees(tids)
    for t in tasks_dicts:
        t["assignee_ids"] = assignees_map.get(str(t["task_id"]), [])

    bundle = build_preview_bundle(board, columns, tasks_dicts)
    await database.execute(
        """UPDATE tasks_schema.task_boards
           SET preview_svg = :svg, preview_dirty = FALSE, preview_updated_at = now()
           WHERE board_id = :bid""",
        {"svg": bundle, "bid": board_id},
    )
    return bundle


async def _debounced_preview_worker(board_id: str) -> None:
    try:
        await asyncio.sleep(PREVIEW_DEBOUNCE_SECONDS)
        await _rebuild_board_preview(board_id)
    except asyncio.CancelledError:
        pass
    except Exception as exc:
        print(f"[tasks_service] Preview rebuild failed for {board_id}: {exc}")
    finally:
        current = _preview_tasks.get(board_id)
        if current is asyncio.current_task():
            _preview_tasks.pop(board_id, None)


async def _mark_board_preview_dirty(board_id: Optional[str]) -> None:
    if not board_id:
        return
    await database.execute(
        "UPDATE tasks_schema.task_boards SET preview_dirty = TRUE WHERE board_id = :bid",
        {"bid": board_id},
    )
    prev = _preview_tasks.pop(board_id, None)
    if prev:
        prev.cancel()
    _preview_tasks[board_id] = asyncio.create_task(_debounced_preview_worker(board_id))


async def _fetch_task_assignees(task_ids: List[str]) -> Dict[str, List[str]]:
    result: Dict[str, List[str]] = {tid: [] for tid in task_ids}
    if not task_ids:
        return result
    params = {f"t{i}": tid for i, tid in enumerate(task_ids)}
    placeholders = ", ".join(f":t{i}" for i in range(len(task_ids)))
    rows = await database.fetch_all(
        f"""SELECT task_id, user_id
            FROM tasks_schema.task_assignees
            WHERE task_id IN ({placeholders})
            ORDER BY is_lead DESC, user_id ASC""",
        params,
    )
    for r in rows:
        result.setdefault(str(r["task_id"]), []).append(str(r["user_id"]))
    return result


async def _sync_task_assignees(task_id: str, assignee_ids: List[str], lead_user_id: Optional[str]) -> None:
    clean: List[str] = []
    if lead_user_id:
        clean.append(lead_user_id)
    for uid in assignee_ids:
        if uid and uid not in clean:
            clean.append(uid)
    await database.execute("DELETE FROM tasks_schema.task_assignees WHERE task_id = :tid", {"tid": task_id})
    for idx, uid in enumerate(clean):
        await database.execute(
            """INSERT INTO tasks_schema.task_assignees (task_id, user_id, is_lead)
               VALUES (:tid, :uid, :is_lead)
               ON CONFLICT (task_id, user_id) DO UPDATE SET is_lead = EXCLUDED.is_lead""",
            {"tid": task_id, "uid": uid, "is_lead": idx == 0},
        )


async def _hydrate_tasks(rows: List[Any]) -> List[Dict[str, Any]]:
    if not rows:
        return []
    task_ids = [str(r["task_id"]) for r in rows]
    assignees_map = await _fetch_task_assignees(task_ids)

    board_ids = sorted({str(r["board_id"]) for r in rows if r["board_id"] is not None})
    boards_map: Dict[str, Dict[str, Any]] = {}
    if board_ids:
        bparams = {f"b{i}": bid for i, bid in enumerate(board_ids)}
        bplace = ", ".join(f":b{i}" for i in range(len(board_ids)))
        brows = await database.fetch_all(
            f"SELECT board_id, name, accent_color FROM tasks_schema.task_boards WHERE board_id IN ({bplace})",
            bparams,
        )
        for br in brows:
            boards_map[str(br["board_id"])] = {
                "name": br["name"],
                "accent_color": normalize_accent_color(br["accent_color"]),
            }

    col_ids = sorted({str(r["column_id"]) for r in rows if r["column_id"] is not None})
    cols_map: Dict[str, str] = {}
    if col_ids:
        cparams = {f"c{i}": cid for i, cid in enumerate(col_ids)}
        cplace = ", ".join(f":c{i}" for i in range(len(col_ids)))
        crows = await database.fetch_all(
            f"SELECT column_id, name FROM tasks_schema.task_board_columns WHERE column_id IN ({cplace})",
            cparams,
        )
        for cr in crows:
            cols_map[str(cr["column_id"])] = cr["name"]

    return [
        _serialize_task(
            r,
            assignee_ids=assignees_map.get(str(r["task_id"]), []),
            board_meta=boards_map.get(str(r["board_id"])) if r["board_id"] else None,
            column_name=cols_map.get(str(r["column_id"])) if r["column_id"] else None,
        )
        for r in rows
    ]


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


async def _task_involved_users(task: Dict[str, Any]) -> set[str]:
    base = {
        uid
        for uid in (
            str(task["creator_id"]),
            str(task["assignee_user_id"]) if task.get("assignee_user_id") else "",
            str(task["taken_by_user_id"]) if task.get("taken_by_user_id") else "",
        )
        if uid
    }
    rows = await database.fetch_all(
        "SELECT user_id FROM tasks_schema.task_assignees WHERE task_id = :tid",
        {"tid": str(task["task_id"])},
    )
    for r in rows:
        base.add(str(r["user_id"]))
    return base


async def _can_work_task(task: Dict[str, Any], user: CurrentUser) -> bool:
    if user.can("*") or user.can("tasks.work_all"):
        return True
    involved = await _task_involved_users(task)
    if user.can("tasks.work_own") and user.user_id in involved:
        return True
    if user.can("tasks.work_department") and (involved & user.own_department_user_ids):
        return True
    if user.can("tasks.work_subdepartments") and (involved & user.subdepartment_user_ids):
        return True
    return False


async def _is_private_board_hidden_from_user(board_id: Optional[str], user: CurrentUser) -> bool:
    if not board_id or user.can("*"):
        return False
    board = await database.fetch_one(
        "SELECT board_id, visibility, creator_id FROM tasks_schema.task_boards WHERE board_id = :bid",
        {"bid": str(board_id)},
    )
    if not board or (board["visibility"] or "public") != "private":
        return False
    if str(board["creator_id"]) == user.user_id:
        return False
    role = await _get_board_member_role(str(board_id), user.user_id)
    return role is None


async def _can_access_task(task: Dict[str, Any], user: CurrentUser, authorization: Optional[str]) -> bool:
    if user.can("*"):
        return True
    involved = await _task_involved_users(task)
    if user.user_id in involved:
        return True
    if task.get("assignee_role_id") and task.get("taken_by_user_id") is None:
        if str(task["assignee_role_id"]) in user.role_ids:
            return True
    # Закрытая доска не раскрывает задачи пользователям без участия на ней, если они не *
    if await _is_private_board_hidden_from_user(task.get("board_id"), user):
        return False
    if user.can("tasks.view_all"):
        return True
    if user.can("tasks.view_department") and (involved & user.own_department_user_ids):
        return True
    if user.can("tasks.view_subdepartments") and (involved & user.subdepartment_user_ids):
        return True
    if task.get("board_id"):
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
            await database.execute(
                """INSERT INTO tasks_schema.task_assignees (task_id, user_id, is_lead)
                   SELECT ta.task_id, :succ, ta.is_lead
                   FROM tasks_schema.task_assignees ta
                   JOIN tasks_schema.tasks t ON t.task_id = ta.task_id
                   WHERE ta.user_id = :old AND t.status <> 'done'
                   ON CONFLICT (task_id, user_id) DO NOTHING""",
                {"succ": successor_id, "old": deactivated_id},
            )
            await database.execute(
                """DELETE FROM tasks_schema.task_assignees ta
                   USING tasks_schema.tasks t
                   WHERE ta.task_id = t.task_id AND ta.user_id = :old AND t.status <> 'done'""",
                {"old": deactivated_id},
            )
            # Если уволенный был владельцем приватной или командной доски без других владельцев — передаём владение преемнику
            owned_boards = await database.fetch_all(
                """SELECT b.board_id
                   FROM tasks_schema.task_boards b
                   LEFT JOIN tasks_schema.task_board_members m ON m.board_id = b.board_id AND m.user_id = :old
                   WHERE (b.creator_id = :old OR m.board_role = 'owner')""",
                {"old": deactivated_id},
            )
            for ob in owned_boards:
                bid = str(ob["board_id"])
                other_owners = await database.fetch_val(
                    """SELECT COUNT(*) FROM tasks_schema.task_board_members
                       WHERE board_id = :bid AND board_role = 'owner' AND user_id <> :old""",
                    {"bid": bid, "old": deactivated_id},
                )
                if not other_owners:
                    await database.execute(
                        """INSERT INTO tasks_schema.task_board_members (board_id, user_id, board_role)
                           VALUES (:bid, :succ, 'owner')
                           ON CONFLICT (board_id, user_id) DO UPDATE SET board_role = 'owner'""",
                        {"bid": bid, "succ": successor_id},
                    )
                    await database.execute(
                        "UPDATE tasks_schema.task_boards SET creator_id = :succ WHERE board_id = :bid AND creator_id = :old",
                        {"bid": bid, "succ": successor_id, "old": deactivated_id},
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
    for task in list(_preview_tasks.values()):
        task.cancel()
    _preview_tasks.clear()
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
    visibility: Literal["public", "private"] = Field(default="public")
    accent_color: str = Field(default="#2563eb", max_length=20)
    department_id: Optional[str] = None
    member_ids: List[str] = Field(default_factory=list)
    columns: Optional[List[str]] = None


class BoardUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=150)
    description: Optional[str] = Field(default=None, max_length=1000)
    visibility: Optional[Literal["public", "private"]] = None
    accent_color: Optional[str] = Field(default=None, max_length=20)
    columns: Optional[List[Dict[str, Any]]] = None


class BoardMemberRoleEntry(BaseModel):
    user_id: str
    board_role: Literal["owner", "editor", "member"] = "member"


class BoardMembersUpdate(BaseModel):
    member_ids: List[str] = Field(default_factory=list)
    members: Optional[List[BoardMemberRoleEntry]] = None


class BoardInviteCreate(BaseModel):
    user_id: str
    board_role: Literal["owner", "editor", "member"] = "member"


class BoardInviteRespond(BaseModel):
    action: Literal["accept", "decline"]


class BoardColumnCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class BoardColumnUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class BoardColumnsReorder(BaseModel):
    column_ids: List[str] = Field(min_length=1)


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=3000)
    status: Optional[str] = None
    priority: str = Field(default="Средний", max_length=20)
    deadline_at: Optional[datetime] = None
    deal_id: Optional[str] = None
    board_id: Optional[str] = None
    column_id: Optional[str] = None
    assignee_user_id: Optional[str] = None
    assignee_ids: List[str] = Field(default_factory=list)
    assignee_role_id: Optional[str] = None
    tags: List[str] = Field(default_factory=list)


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = Field(default=None, max_length=3000)
    status: Optional[str] = None
    priority: Optional[str] = Field(default=None, max_length=20)
    deadline_at: Optional[datetime] = None
    board_id: Optional[str] = None
    column_id: Optional[str] = None
    deal_id: Optional[str] = None
    assignee_user_id: Optional[str] = None
    assignee_ids: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    sort_order: Optional[int] = None


def _validate_board_assignees_scope(target_ids: List[str], current_user: CurrentUser) -> None:
    if current_user.can("*") or current_user.can("tasks.assign_other_departments"):
        return
    can_subdepts = current_user.can("tasks.work_subdepartments") or current_user.can("tasks.view_subdepartments")
    allowed = set(current_user.own_department_user_ids) | {current_user.user_id}
    if can_subdepts:
        allowed |= set(current_user.subdepartment_user_ids)
    for uid in target_ids:
        if uid and uid not in allowed:
            raise HTTPException(
                status_code=403,
                detail="Нет права ставить задачи сотрудникам других отделов (tasks.assign_other_departments)",
            )


async def _load_boards_response(rows: List[Any], current_user: CurrentUser, theme: str = "dark") -> List[Dict[str, Any]]:
    if not rows:
        return []
    cols = await database.fetch_all("SELECT * FROM tasks_schema.task_board_columns ORDER BY position ASC, column_id ASC")
    cols_by_board: Dict[str, List[Dict[str, Any]]] = {}
    for col in cols:
        cols_by_board.setdefault(str(col["board_id"]), []).append(_serialize_column(col))

    board_ids = [str(r["board_id"]) for r in rows]
    members_by_board: Dict[str, List[Dict[str, Any]]] = {bid: [] for bid in board_ids}
    counts_by_board: Dict[str, Dict[str, int]] = {bid: {"total": 0, "overdue": 0} for bid in board_ids}

    mem_params = {f"b{i}": bid for i, bid in enumerate(board_ids)}
    placeholders = ", ".join(f":b{i}" for i in range(len(board_ids)))
    mem_rows = await database.fetch_all(
        f"SELECT board_id, user_id, board_role FROM tasks_schema.task_board_members WHERE board_id IN ({placeholders})",
        mem_params,
    )
    for m in mem_rows:
        members_by_board[str(m["board_id"])].append(
            {"user_id": str(m["user_id"]), "board_role": m["board_role"] or "member"}
        )

    stat_rows = await database.fetch_all(
        f"""SELECT board_id,
                   COUNT(*) AS total,
                   COUNT(*) FILTER (WHERE status <> 'done' AND deadline_at IS NOT NULL AND deadline_at < now()) AS overdue
            FROM tasks_schema.tasks
            WHERE board_id IN ({placeholders})
            GROUP BY board_id""",
        mem_params,
    )
    for st in stat_rows:
        counts_by_board[str(st["board_id"])] = {
            "total": int(st["total"] or 0),
            "overdue": int(st["overdue"] or 0),
        }

    items = []
    for r in rows:
        bid = str(r["board_id"])
        board_dict = dict(r)
        bundle = board_dict.get("preview_svg") or ""
        if board_dict.get("preview_dirty") or not bundle:
            bundle = await _rebuild_board_preview(bid)
        svg_text = extract_preview_svg(bundle, theme)
        can_manage = await _can_manage_board(board_dict, current_user)
        stats = counts_by_board.get(bid, {"total": 0, "overdue": 0})
        items.append(
            _serialize_board(
                board_dict,
                cols_by_board.get(bid, []),
                members_by_board.get(bid, []),
                current_user,
                can_manage=can_manage,
                task_count=stats["total"],
                overdue_count=stats["overdue"],
                preview_svg_text=svg_text,
            )
        )
    return items


@app.get("/api/boards")
async def list_boards(
    theme: str = Query(default="dark"),
    current_user: CurrentUser = Depends(get_current_user),
):
    if current_user.can("*"):
        rows = await database.fetch_all("SELECT * FROM tasks_schema.task_boards ORDER BY created_at DESC, board_id ASC")
    else:
        clauses = [
            "b.creator_id = :uid",
            "m.user_id = :uid",
        ]
        if current_user.can("boards.view"):
            clauses.append("b.visibility = 'public'")
        rows = await database.fetch_all(
            f"""SELECT DISTINCT b.*
                FROM tasks_schema.task_boards b
                LEFT JOIN tasks_schema.task_board_members m ON m.board_id = b.board_id AND m.user_id = :uid
                WHERE {' OR '.join(clauses)}
                ORDER BY b.created_at DESC, b.board_id ASC""",
            {"uid": current_user.user_id},
        )
    items = await _load_boards_response(rows, current_user, theme=theme)
    return {"items": items}


@app.get("/api/boards/invites/my")
async def list_my_board_invites(current_user: CurrentUser = Depends(get_current_user)):
    rows = await database.fetch_all(
        """SELECT i.invite_id, i.board_id, i.invited_by, i.board_role, i.status, i.created_at,
                  b.name AS board_name, b.description AS board_description, b.visibility, b.accent_color
           FROM tasks_schema.task_board_invites i
           JOIN tasks_schema.task_boards b ON b.board_id = i.board_id
           WHERE i.user_id = :uid AND i.status = 'pending'
           ORDER BY i.created_at DESC""",
        {"uid": current_user.user_id},
    )
    items = []
    for r in rows:
        d = dict(r)
        items.append(
            {
                "invite_id": str(d["invite_id"]),
                "board_id": str(d["board_id"]),
                "invited_by": str(d["invited_by"]),
                "board_role": d["board_role"],
                "status": d["status"],
                "board_name": d["board_name"],
                "board_description": d["board_description"] or "",
                "visibility": d["visibility"],
                "accent_color": normalize_accent_color(d.get("accent_color")),
                "created_at": _serialize_dt(d.get("created_at")),
            }
        )
    return {"items": items}


@app.post("/api/boards/invites/{invite_id}/respond")
async def respond_board_invite(
    invite_id: str,
    body: BoardInviteRespond,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        uuid.UUID(invite_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Приглашение не найдено")
    invite = await database.fetch_one(
        "SELECT * FROM tasks_schema.task_board_invites WHERE invite_id = :iid AND user_id = :uid",
        {"iid": invite_id, "uid": current_user.user_id},
    )
    if not invite:
        raise HTTPException(status_code=404, detail="Приглашение не найдено")
    if invite["status"] != "pending":
        raise HTTPException(status_code=400, detail="На это приглашение уже дан ответ")

    new_status = "accepted" if body.action == "accept" else "declined"
    async with database.transaction():
        await database.execute(
            "UPDATE tasks_schema.task_board_invites SET status = :st WHERE invite_id = :iid",
            {"st": new_status, "iid": invite_id},
        )
        if body.action == "accept":
            await database.execute(
                """INSERT INTO tasks_schema.task_board_members (board_id, user_id, board_role)
                   VALUES (:bid, :uid, :role)
                   ON CONFLICT (board_id, user_id) DO UPDATE SET board_role = EXCLUDED.board_role""",
                {"bid": str(invite["board_id"]), "uid": current_user.user_id, "role": invite["board_role"]},
            )
    return {"status": new_status, "board_id": str(invite["board_id"])}


@app.get("/api/boards/{board_id}/preview.svg")
async def get_board_preview_svg(
    board_id: str,
    theme: str = Query(default="dark"),
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    if not await _can_access_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет доступа к этой доске")
    bundle = board.get("preview_svg") or ""
    if board.get("preview_dirty") or not bundle:
        bundle = await _rebuild_board_preview(board_id)
    svg_text = extract_preview_svg(bundle, theme)
    return Response(content=svg_text, media_type="image/svg+xml", headers={"Cache-Control": "no-cache"})


@app.post("/api/boards", status_code=201)
async def create_board(body: BoardCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_any_permission(current_user, "boards.create", "boards.work")
    if body.scope_type not in ("company", "department", "team"):
        raise HTTPException(status_code=400, detail="Неверный scope_type")
    if body.scope_type == "department" and not body.department_id:
        raise HTTPException(status_code=400, detail="Для доски отдела нужно указать department_id")
    board_id = str(uuid.uuid4())
    accent_color = normalize_accent_color(body.accent_color)
    members = sorted(set(body.member_ids) | {current_user.user_id})
    default_cols = [c.strip() for c in (body.columns or ["К выполнению", "В работе", "Готово"]) if c.strip()]
    if not default_cols:
        default_cols = ["К выполнению", "В работе", "Готово"]

    async with database.transaction():
        await database.execute(
            """INSERT INTO tasks_schema.task_boards (
                   board_id, name, description, scope_type, visibility, accent_color, department_id, creator_id, preview_dirty
               ) VALUES (
                   :bid, :name, :desc, :scope, :vis, :color, :did, :cid, TRUE
               )""",
            {
                "bid": board_id,
                "name": body.name.strip(),
                "desc": body.description.strip(),
                "scope": body.scope_type,
                "vis": body.visibility,
                "color": accent_color,
                "did": body.department_id if body.scope_type == "department" else None,
                "cid": current_user.user_id,
            },
        )
        for uid in members:
            role = "owner" if uid == current_user.user_id else "member"
            await database.execute(
                """INSERT INTO tasks_schema.task_board_members (board_id, user_id, board_role)
                   VALUES (:bid, :uid, :role) ON CONFLICT DO NOTHING""",
                {"bid": board_id, "uid": uid, "role": role},
            )
        for pos, cname in enumerate(default_cols, start=1):
            await database.execute(
                """INSERT INTO tasks_schema.task_board_columns (column_id, board_id, name, position)
                   VALUES (:col_id, :bid, :name, :pos)""",
                {"col_id": str(uuid.uuid4()), "bid": board_id, "name": cname[:120], "pos": pos},
            )
    await _rebuild_board_preview(board_id)
    return {
        "board_id": board_id,
        "name": body.name.strip(),
        "visibility": body.visibility,
        "accent_color": accent_color,
        "member_ids": members,
    }


@app.patch("/api/boards/{board_id}")
async def update_board(board_id: str, body: BoardUpdate, current_user: CurrentUser = Depends(get_current_user)):
    board = await _get_board_or_404(board_id)
    if not await _can_manage_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав редактировать эту доску")
    updates: List[str] = []
    params: Dict[str, Any] = {"bid": board_id}
    if body.name is not None:
        updates.append("name = :name")
        params["name"] = body.name.strip()
    if body.description is not None:
        updates.append("description = :desc")
        params["desc"] = body.description.strip()
    if body.visibility is not None:
        updates.append("visibility = :vis")
        params["vis"] = body.visibility
    if body.accent_color is not None:
        updates.append("accent_color = :color")
        params["color"] = normalize_accent_color(body.accent_color)

    async with database.transaction():
        if updates:
            await database.execute(
                f"UPDATE tasks_schema.task_boards SET {', '.join(updates)} WHERE board_id = :bid",
                params,
            )
        if body.columns is not None:
            existing_cols = await database.fetch_all(
                "SELECT column_id FROM tasks_schema.task_board_columns WHERE board_id = :bid",
                {"bid": board_id},
            )
            existing_ids = {str(c["column_id"]) for c in existing_cols}
            kept_ids: List[str] = []
            for pos, col in enumerate(body.columns, start=1):
                cname = str(col.get("name") or "").strip()[:120]
                if not cname:
                    continue
                cid = str(col.get("column_id") or "")
                if cid and cid in existing_ids:
                    kept_ids.append(cid)
                    await database.execute(
                        "UPDATE tasks_schema.task_board_columns SET name = :name, position = :pos WHERE column_id = :cid",
                        {"name": cname, "pos": pos, "cid": cid},
                    )
                else:
                    new_cid = str(uuid.uuid4())
                    kept_ids.append(new_cid)
                    await database.execute(
                        """INSERT INTO tasks_schema.task_board_columns (column_id, board_id, name, position)
                           VALUES (:cid, :bid, :name, :pos)""",
                        {"cid": new_cid, "bid": board_id, "name": cname, "pos": pos},
                    )
            if kept_ids:
                fallback_cid = kept_ids[0]
                for old_cid in existing_ids - set(kept_ids):
                    await database.execute(
                        "UPDATE tasks_schema.tasks SET column_id = :fcid WHERE board_id = :bid AND column_id = :ocid",
                        {"fcid": fallback_cid, "bid": board_id, "ocid": old_cid},
                    )
                    await database.execute(
                        "DELETE FROM tasks_schema.task_board_columns WHERE column_id = :ocid",
                        {"ocid": old_cid},
                    )
    await _rebuild_board_preview(board_id)
    updated_row = await _get_board_or_404(board_id)
    loaded = await _load_boards_response([updated_row], current_user)
    return loaded[0]


@app.post("/api/boards/{board_id}/join")
async def join_public_board(board_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "boards.view")
    board = await _get_board_or_404(board_id)
    if (board.get("visibility") or "public") == "private" and not current_user.can("*"):
        raise HTTPException(status_code=403, detail="В закрытую доску можно вступить только по персональному приглашению")
    await database.execute(
        """INSERT INTO tasks_schema.task_board_members (board_id, user_id, board_role)
           VALUES (:bid, :uid, 'member') ON CONFLICT (board_id, user_id) DO NOTHING""",
        {"bid": board_id, "uid": current_user.user_id},
    )
    return {"status": "joined", "board_id": board_id}


@app.get("/api/boards/{board_id}/invites")
async def list_board_invites(board_id: str, current_user: CurrentUser = Depends(get_current_user)):
    board = await _get_board_or_404(board_id)
    if not await _can_invite_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав просматривать приглашения этой доски")
    rows = await database.fetch_all(
        """SELECT invite_id, board_id, user_id, invited_by, board_role, status, created_at
           FROM tasks_schema.task_board_invites
           WHERE board_id = :bid
           ORDER BY created_at DESC""",
        {"bid": board_id},
    )
    return {
        "items": [
            {
                "invite_id": str(r["invite_id"]),
                "board_id": str(r["board_id"]),
                "user_id": str(r["user_id"]),
                "invited_by": str(r["invited_by"]),
                "board_role": r["board_role"],
                "status": r["status"],
                "created_at": _serialize_dt(r["created_at"]),
            }
            for r in rows
        ]
    }


@app.post("/api/boards/{board_id}/invites", status_code=201)
async def create_board_invite(
    board_id: str,
    body: BoardInviteCreate,
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    if not await _can_invite_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав приглашать участников на эту доску")
    try:
        uuid.UUID(body.user_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Некорректный идентификатор сотрудника")
    existing_member = await _get_board_member_role(board_id, body.user_id)
    if existing_member is not None:
        raise HTTPException(status_code=409, detail="Сотрудник уже является участником этой доски")

    invite_id = str(uuid.uuid4())
    row = await database.fetch_one(
        """INSERT INTO tasks_schema.task_board_invites (invite_id, board_id, user_id, invited_by, board_role, status)
           VALUES (:iid, :bid, :uid, :by_uid, :role, 'pending')
           ON CONFLICT (board_id, user_id) DO UPDATE
               SET invited_by = EXCLUDED.invited_by,
                   board_role = EXCLUDED.board_role,
                   status = 'pending',
                   created_at = now()
           RETURNING *""",
        {
            "iid": invite_id,
            "bid": board_id,
            "uid": body.user_id,
            "by_uid": current_user.user_id,
            "role": body.board_role,
        },
    )
    await kafka.publish(
        "crm.tasks.events",
        build_event_envelope(
            event_type="board_invite_created",
            entity_type="board",
            entity_id=board_id,
            actor_id=current_user.user_id,
            payload={
                "invite_id": str(row["invite_id"]),
                "board_id": board_id,
                "board_name": board["name"],
                "target_user_id": body.user_id,
                "board_role": body.board_role,
                "actor_name": current_user.full_name,
            },
        ),
        key=board_id,
    )
    return {
        "invite_id": str(row["invite_id"]),
        "board_id": board_id,
        "user_id": str(row["user_id"]),
        "invited_by": str(row["invited_by"]),
        "board_role": row["board_role"],
        "status": row["status"],
        "created_at": _serialize_dt(row["created_at"]),
    }


@app.put("/api/boards/{board_id}/members")
async def update_board_members(board_id: str, body: BoardMembersUpdate, current_user: CurrentUser = Depends(get_current_user)):
    board = await _get_board_or_404(board_id)
    if not await _can_manage_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав изменять состав этой доски")

    role_by_user: Dict[str, str] = {}
    if body.members is not None:
        for entry in body.members:
            role_by_user[entry.user_id] = entry.board_role
    for uid in body.member_ids:
        role_by_user.setdefault(uid, "member")
    creator_id = str(board["creator_id"])
    if creator_id in role_by_user:
        role_by_user[creator_id] = "owner"
    unique_members = sorted(role_by_user.keys())

    async with database.transaction():
        await database.execute("DELETE FROM tasks_schema.task_board_members WHERE board_id = :bid", {"bid": board_id})
        for uid in unique_members:
            await database.execute(
                """INSERT INTO tasks_schema.task_board_members (board_id, user_id, board_role)
                   VALUES (:bid, :uid, :role) ON CONFLICT DO NOTHING""",
                {"bid": board_id, "uid": uid, "role": role_by_user[uid]},
            )
    return {
        "board_id": board_id,
        "member_ids": unique_members,
        "members": [{"user_id": uid, "board_role": role_by_user[uid]} for uid in unique_members],
    }


@app.delete("/api/boards/{board_id}/members/{member_user_id}")
async def remove_board_member(
    board_id: str,
    member_user_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    is_self = member_user_id == current_user.user_id
    if not is_self and not await _can_manage_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав удалить участника доски")
    if member_user_id == str(board["creator_id"]):
        raise HTTPException(status_code=400, detail="Создатель доски не может покинуть её без передачи прав")
    await database.execute(
        "DELETE FROM tasks_schema.task_board_members WHERE board_id = :bid AND user_id = :uid",
        {"bid": board_id, "uid": member_user_id},
    )
    return {"status": "removed"}


@app.delete("/api/boards/{board_id}")
async def delete_board(board_id: str, current_user: CurrentUser = Depends(get_current_user)):
    board = await _get_board_or_404(board_id)
    if not await _can_manage_board(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав удалить эту доску")
    await database.execute("DELETE FROM tasks_schema.task_boards WHERE board_id = :bid", {"bid": board_id})
    prev = _preview_tasks.pop(board_id, None)
    if prev:
        prev.cancel()
    return {"status": "deleted"}


@app.post("/api/boards/{board_id}/columns", status_code=201)
async def create_board_column(
    board_id: str,
    body: BoardColumnCreate,
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    if not await _can_edit_board_columns(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав добавлять колонки на эту доску")
    cname = body.name.strip()[:120]
    if not cname:
        raise HTTPException(status_code=400, detail="Введите название колонки")
    max_pos = await database.fetch_val(
        "SELECT COALESCE(MAX(position), 0) FROM tasks_schema.task_board_columns WHERE board_id = :bid",
        {"bid": board_id},
    )
    col_id = str(uuid.uuid4())
    row = await database.fetch_one(
        """INSERT INTO tasks_schema.task_board_columns (column_id, board_id, name, position)
           VALUES (:cid, :bid, :name, :pos)
           RETURNING *""",
        {"cid": col_id, "bid": board_id, "name": cname, "pos": int(max_pos or 0) + 1},
    )
    await _mark_board_preview_dirty(board_id)
    await kafka.publish(
        "crm.tasks.events",
        build_event_envelope(
            event_type="board_columns_updated",
            entity_type="task",
            entity_id=col_id,
            actor_id=current_user.user_id,
            payload={"board_id": board_id, "column_id": col_id},
        ),
        key=board_id,
    )
    return _serialize_column(row)


@app.patch("/api/boards/{board_id}/columns/reorder")
async def reorder_board_columns(
    board_id: str,
    body: BoardColumnsReorder,
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    if not await _can_edit_board_columns(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав менять порядок колонок")
    existing = await database.fetch_all(
        "SELECT column_id FROM tasks_schema.task_board_columns WHERE board_id = :bid ORDER BY position ASC",
        {"bid": board_id},
    )
    existing_ids = [str(r["column_id"]) for r in existing]
    ordered = [cid for cid in body.column_ids if cid in existing_ids]
    for cid in existing_ids:
        if cid not in ordered:
            ordered.append(cid)
    async with database.transaction():
        for pos, cid in enumerate(ordered, start=1):
            await database.execute(
                "UPDATE tasks_schema.task_board_columns SET position = :pos WHERE column_id = :cid AND board_id = :bid",
                {"pos": pos, "cid": cid, "bid": board_id},
            )
    await _mark_board_preview_dirty(board_id)
    await kafka.publish(
        "crm.tasks.events",
        build_event_envelope(
            event_type="board_columns_reordered",
            entity_type="task",
            entity_id=board_id,
            actor_id=current_user.user_id,
            payload={"board_id": board_id, "column_ids": ordered},
        ),
        key=board_id,
    )
    rows = await database.fetch_all(
        "SELECT * FROM tasks_schema.task_board_columns WHERE board_id = :bid ORDER BY position ASC, column_id ASC",
        {"bid": board_id},
    )
    return {"items": [_serialize_column(r) for r in rows]}


@app.patch("/api/boards/{board_id}/columns/{column_id}")
async def update_board_column(
    board_id: str,
    column_id: str,
    body: BoardColumnUpdate,
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    if not await _can_edit_board_columns(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав переименовывать колонки")
    cname = body.name.strip()[:120]
    if not cname:
        raise HTTPException(status_code=400, detail="Введите название колонки")
    row = await database.fetch_one(
        """UPDATE tasks_schema.task_board_columns
           SET name = :name
           WHERE column_id = :cid AND board_id = :bid
           RETURNING *""",
        {"name": cname, "cid": column_id, "bid": board_id},
    )
    if not row:
        raise HTTPException(status_code=404, detail="Колонка не найдена")
    await _mark_board_preview_dirty(board_id)
    return _serialize_column(row)


@app.delete("/api/boards/{board_id}/columns/{column_id}")
async def delete_board_column(
    board_id: str,
    column_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    board = await _get_board_or_404(board_id)
    if not await _can_edit_board_columns(board, current_user):
        raise HTTPException(status_code=403, detail="Нет прав удалять колонки")
    cols = await database.fetch_all(
        "SELECT * FROM tasks_schema.task_board_columns WHERE board_id = :bid ORDER BY position ASC, column_id ASC",
        {"bid": board_id},
    )
    target = next((c for c in cols if str(c["column_id"]) == column_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Колонка не найдена")
    if len(cols) <= 1:
        raise HTTPException(status_code=400, detail="На доске должна остаться хотя бы одна колонка")
    fallback = next(c for c in cols if str(c["column_id"]) != column_id)
    async with database.transaction():
        await database.execute(
            "UPDATE tasks_schema.tasks SET column_id = :fcid WHERE board_id = :bid AND column_id = :ocid",
            {"fcid": str(fallback["column_id"]), "bid": board_id, "ocid": column_id},
        )
        await database.execute(
            "DELETE FROM tasks_schema.task_board_columns WHERE column_id = :cid AND board_id = :bid",
            {"cid": column_id, "bid": board_id},
        )
    await _mark_board_preview_dirty(board_id)
    return {"status": "deleted", "fallback_column_id": str(fallback["column_id"])}


def _scope_users_clause(prefix: str, user_ids: set[str], params: Dict[str, Any]) -> Optional[str]:
    if not user_ids:
        return None
    ordered = sorted(user_ids)
    placeholders = ", ".join(f":{prefix}{i}" for i in range(len(ordered)))
    for i, uid in enumerate(ordered):
        params[f"{prefix}{i}"] = uid
    return (
        f"(creator_id IN ({placeholders}) OR assignee_user_id IN ({placeholders}) "
        f"OR taken_by_user_id IN ({placeholders}) "
        f"OR EXISTS (SELECT 1 FROM tasks_schema.task_assignees ta WHERE ta.task_id = tasks_schema.tasks.task_id AND ta.user_id IN ({placeholders})))"
    )


def _private_board_visibility_clause(
    viewer_param: str,
    current_user: CurrentUser,
    params: Dict[str, Any],
    table_ref: str = "tasks_schema.tasks",
) -> Optional[str]:
    if current_user.can("*"):
        return None
    params[viewer_param] = current_user.user_id
    return (
        f"({table_ref}.board_id IS NULL OR EXISTS ("
        f"SELECT 1 FROM tasks_schema.task_boards tb "
        f"LEFT JOIN tasks_schema.task_board_members tbm ON tbm.board_id = tb.board_id AND tbm.user_id = :{viewer_param} "
        f"WHERE tb.board_id = {table_ref}.board_id "
        f"AND (tb.visibility = 'public' OR tb.creator_id = :{viewer_param} OR tbm.user_id IS NOT NULL)))"
    )


@app.get("/api/tasks/employees")
async def list_supervised_employees(
    authorization: Optional[str] = Header(None),
    current_user: CurrentUser = Depends(get_current_user),
):
    require_any_permission(current_user, "tasks.view_department", "tasks.view_subdepartments", "tasks.view_all")
    if not AUTH_SERVICE_URL or not authorization:
        return {"departments": [], "items": []}
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            users_resp, depts_resp = await asyncio.gather(
                client.get(f"{AUTH_SERVICE_URL}/api/users", headers={"Authorization": authorization}),
                client.get(f"{AUTH_SERVICE_URL}/api/org/departments", headers={"Authorization": authorization}),
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="Сервис сотрудников временно недоступен")
    if users_resp.status_code >= 400 or depts_resp.status_code >= 400:
        raise HTTPException(status_code=502, detail="Не удалось получить структуру сотрудников")

    all_users = [u for u in (users_resp.json().get("items") or []) if u.get("is_active", True)]
    all_depts = depts_resp.json().get("items") or []

    see_all = current_user.can("*") or current_user.can("tasks.view_all")
    allowed_user_ids: Optional[set[str]] = None
    allowed_dept_ids: Optional[set[str]] = None
    if not see_all:
        allowed_user_ids = set()
        allowed_dept_ids = set()
        if current_user.can("tasks.view_department"):
            allowed_user_ids |= set(current_user.own_department_user_ids)
            allowed_dept_ids |= set(current_user.own_department_ids)
        if current_user.can("tasks.view_subdepartments"):
            allowed_user_ids |= set(current_user.subdepartment_user_ids)
            allowed_dept_ids |= set(current_user.subdepartment_ids)

    visible_users = [u for u in all_users if allowed_user_ids is None or u["user_id"] in allowed_user_ids]
    visible_depts = [d for d in all_depts if allowed_dept_ids is None or d["department_id"] in allowed_dept_ids]
    visible_ids = [u["user_id"] for u in visible_users]

    counts: Dict[str, Dict[str, int]] = {
        uid: {"active_count": 0, "overdue_count": 0, "in_progress_count": 0, "review_count": 0, "done_count": 0}
        for uid in visible_ids
    }
    if visible_ids:
        params: Dict[str, Any] = {}
        placeholders = ", ".join(f":u{i}" for i in range(len(visible_ids)))
        for i, uid in enumerate(visible_ids):
            params[f"u{i}"] = uid
        vis_clause = _private_board_visibility_clause("viewer_uid", current_user, params, table_ref="t")
        vis_sql = f"AND {vis_clause}" if vis_clause else ""
        stat_rows = await database.fetch_all(
            f"""WITH user_tasks AS (
                    SELECT DISTINCT
                           CASE WHEN t.taken_by_user_id IS NOT NULL THEN t.taken_by_user_id
                                WHEN ta.user_id IS NOT NULL THEN ta.user_id
                                ELSE t.assignee_user_id END AS emp_id,
                           t.task_id, t.status, t.deadline_at
                    FROM tasks_schema.tasks t
                    LEFT JOIN tasks_schema.task_assignees ta ON ta.task_id = t.task_id
                    WHERE 1=1 {vis_sql}
                )
                SELECT emp_id,
                       COUNT(*) FILTER (WHERE status <> 'done') AS active_count,
                       COUNT(*) FILTER (WHERE status <> 'done' AND deadline_at IS NOT NULL AND deadline_at < now()) AS overdue_count,
                       COUNT(*) FILTER (WHERE status = 'in_progress') AS in_progress_count,
                       COUNT(*) FILTER (WHERE status = 'review') AS review_count,
                       COUNT(*) FILTER (WHERE status = 'done') AS done_count
                FROM user_tasks
                WHERE emp_id IN ({placeholders})
                GROUP BY emp_id""",
            params,
        )
        for sr in stat_rows:
            uid = str(sr["emp_id"])
            if uid in counts:
                counts[uid] = {
                    "active_count": int(sr["active_count"] or 0),
                    "overdue_count": int(sr["overdue_count"] or 0),
                    "in_progress_count": int(sr["in_progress_count"] or 0),
                    "review_count": int(sr["review_count"] or 0),
                    "done_count": int(sr["done_count"] or 0),
                }

    items = [{**u, **counts.get(u["user_id"], {})} for u in visible_users]
    return {"departments": visible_depts, "items": items}


@app.get("/api/tasks/employees/{target_user_id}")
async def get_supervised_employee_workspace(
    target_user_id: str,
    theme: str = Query(default="dark"),
    current_user: CurrentUser = Depends(get_current_user),
):
    require_any_permission(current_user, "tasks.view_department", "tasks.view_subdepartments", "tasks.view_all")
    try:
        uuid.UUID(target_user_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Сотрудник не найден")

    if not (current_user.can("*") or current_user.can("tasks.view_all")):
        allowed = set()
        if current_user.can("tasks.view_department"):
            allowed |= set(current_user.own_department_user_ids)
        if current_user.can("tasks.view_subdepartments"):
            allowed |= set(current_user.subdepartment_user_ids)
        if target_user_id not in allowed:
            raise HTTPException(status_code=403, detail="Нет доступа к задачам этого сотрудника")

    params: Dict[str, Any] = {"tuid": target_user_id}
    vis_clause = _private_board_visibility_clause("viewer_uid", current_user, params)
    vis_sql = f"AND {vis_clause}" if vis_clause else ""

    task_rows = await database.fetch_all(
        f"""SELECT *
            FROM tasks_schema.tasks
            WHERE (
                assignee_user_id = :tuid
                OR taken_by_user_id = :tuid
                OR EXISTS (
                    SELECT 1 FROM tasks_schema.task_assignees ta
                    WHERE ta.task_id = tasks_schema.tasks.task_id AND ta.user_id = :tuid
                )
            )
              {vis_sql}
            ORDER BY (status = 'done') ASC, deadline_at ASC NULLS LAST, created_at DESC""",
        params,
    )
    tasks = await _hydrate_tasks(task_rows)

    board_clauses = ["(b.creator_id = :tuid OR tm.user_id = :tuid)"]
    bparams: Dict[str, Any] = {"tuid": target_user_id}
    if not current_user.can("*"):
        bparams["vuid"] = current_user.user_id
        board_clauses.append(
            "(b.visibility = 'public' OR b.creator_id = :vuid OR EXISTS ("
            "SELECT 1 FROM tasks_schema.task_board_members vm WHERE vm.board_id = b.board_id AND vm.user_id = :vuid))"
        )
    board_rows = await database.fetch_all(
        f"""SELECT DISTINCT b.*
            FROM tasks_schema.task_boards b
            LEFT JOIN tasks_schema.task_board_members tm ON tm.board_id = b.board_id
            WHERE {' AND '.join(board_clauses)}
            ORDER BY b.created_at DESC, b.board_id ASC""",
        bparams,
    )
    boards = await _load_boards_response(board_rows, current_user, theme=theme)
    return {"user_id": target_user_id, "tasks": tasks, "boards": boards}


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
        clauses.append(
            "(assignee_user_id = :uid OR taken_by_user_id = :uid "
            "OR EXISTS (SELECT 1 FROM tasks_schema.task_assignees ta WHERE ta.task_id = tasks_schema.tasks.task_id AND ta.user_id = :uid))"
        )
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
        vis_clause = _private_board_visibility_clause("viewer_uid", current_user, params)
        if vis_clause:
            clauses.append(vis_clause)
    elif scope == "subdepartments":
        require_permission(current_user, "tasks.view_subdepartments")
        sub_clause = _scope_users_clause("su", current_user.subdepartment_user_ids, params)
        if not sub_clause:
            return {"items": []}
        clauses.append(sub_clause)
        vis_clause = _private_board_visibility_clause("viewer_uid", current_user, params)
        if vis_clause:
            clauses.append(vis_clause)
    elif scope == "all":
        require_permission(current_user, "tasks.view_all")
        vis_clause = _private_board_visibility_clause("viewer_uid", current_user, params)
        if vis_clause:
            clauses.append(vis_clause)

    if status:
        if status not in VALID_STATUSES:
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
    return {"items": await _hydrate_tasks(rows)}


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
    hydrated = await _hydrate_tasks([row])
    return hydrated[0]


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
    involved = await _task_involved_users(task)
    if target_user_id in involved:
        return {"allowed": True}
    if task.get("board_id"):
        board = await database.fetch_one(
            "SELECT * FROM tasks_schema.task_boards WHERE board_id = :bid",
            {"bid": str(task["board_id"])},
        )
        if board:
            if str(board["creator_id"]) == target_user_id:
                return {"allowed": True}
            member = await database.fetch_one(
                "SELECT 1 FROM tasks_schema.task_board_members WHERE board_id = :bid AND user_id = :uid",
                {"bid": str(task["board_id"]), "uid": target_user_id},
            )
            if member is not None:
                return {"allowed": True}
            return {"allowed": (board["visibility"] or "public") == "public"}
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
    if body.status is not None and body.status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail="Недопустимый статус задачи")
    if body.deal_id:
        await _verify_deal_access(body.deal_id, authorization)

    can_assign_any = current_user.can("tasks.assign_other_departments")
    can_subdepts = current_user.can("tasks.work_subdepartments") or current_user.can("tasks.view_subdepartments")
    allowed_depts = set(current_user.own_department_ids)
    if can_subdepts:
        allowed_depts |= set(current_user.subdepartment_ids)

    merged_assignees: List[str] = []
    if body.assignee_user_id:
        merged_assignees.append(body.assignee_user_id)
    for uid in body.assignee_ids:
        if uid and uid not in merged_assignees:
            merged_assignees.append(uid)

    if not merged_assignees and not body.assignee_role_id:
        merged_assignees = [current_user.user_id]
    assignee_user_id = merged_assignees[0] if merged_assignees else None

    _validate_board_assignees_scope(merged_assignees, current_user)
    if not can_assign_any and body.assignee_role_id and body.assignee_role_id not in current_user.role_ids:
        raise HTTPException(
            status_code=403,
            detail="Нет права назначать задачи на роли других отделов (tasks.assign_other_departments)",
        )

    resolved_column_id = body.column_id
    resolved_status = body.status or "open"
    if body.board_id:
        board = await _get_board_or_404(body.board_id)
        if not await _can_access_board(board, current_user):
            raise HTTPException(status_code=403, detail="Нет доступа к этой доске")
        if (
            not can_assign_any
            and board.get("scope_type") == "department"
            and board.get("department_id")
            and str(board["department_id"]) not in allowed_depts
            and not await _get_board_member_role(body.board_id, current_user.user_id)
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
            resolved_status = COLUMN_NAME_TO_STATUS.get(col_match["name"], resolved_status)
        elif cols:
            target_cname = STATUS_TO_COLUMN_NAME.get(resolved_status, "К выполнению")
            matched_col = next((c for c in cols if c["name"] == target_cname), cols[0])
            resolved_column_id = str(matched_col["column_id"])

    clean_tags = [t.strip()[:40] for t in body.tags if str(t).strip()][:12]
    task_id = str(uuid.uuid4())
    async with database.transaction():
        await database.execute(
            """INSERT INTO tasks_schema.tasks (
                   task_id, title, description, status, priority, deadline_at, deal_id,
                   board_id, column_id, creator_id, assignee_user_id, assignee_role_id, tags
               ) VALUES (
                   :tid, :title, :desc, :status, :priority, :deadline, :did,
                   :bid, :col_id, :cid, :auid, :arid, CAST(:tags AS jsonb)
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
                "tags": json.dumps(clean_tags, ensure_ascii=False),
            },
        )
        await _sync_task_assignees(task_id, merged_assignees, assignee_user_id)

    if body.board_id:
        await _mark_board_preview_dirty(body.board_id)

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
    hydrated = await _hydrate_tasks([row])
    return hydrated[0]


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

    await database.execute(
        """INSERT INTO tasks_schema.task_assignees (task_id, user_id, is_lead)
           VALUES (:tid, :uid, TRUE)
           ON CONFLICT (task_id, user_id) DO UPDATE SET is_lead = TRUE""",
        {"tid": task_id, "uid": current_user.user_id},
    )
    if claimed["board_id"]:
        await _mark_board_preview_dirty(str(claimed["board_id"]))

    await kafka.publish(
        "crm.tasks.events",
        build_event_envelope(
            event_type="task_claimed",
            entity_type="task",
            entity_id=task_id,
            actor_id=current_user.user_id,
            payload={
                "task_id": task_id,
                "title": claimed["title"],
                "board_id": str(claimed["board_id"]) if claimed["board_id"] else None,
                "actor_name": current_user.full_name,
            },
        ),
        key=task_id,
    )
    hydrated = await _hydrate_tasks([claimed])
    return hydrated[0]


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
    content_fields = {"title", "description", "priority", "deadline_at", "assignee_user_id", "assignee_ids", "board_id", "deal_id", "tags"}
    is_content_edit = bool(set(payload_data) & content_fields)
    involved = await _task_involved_users(existing)
    is_assignee = current_user.user_id in (involved - {str(existing["creator_id"])})
    can_work = await _can_work_task(existing, current_user)
    if is_content_edit:
        if not can_work:
            raise HTTPException(status_code=403, detail="Недостаточно прав для редактирования задачи")
    elif not (can_work or is_assignee):
        raise HTTPException(status_code=403, detail="Недостаточно прав для изменения статуса задачи")

    if body.status is not None and body.status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail="Недопустимый статус задачи")

    new_assignees: Optional[List[str]] = None
    if "assignee_ids" in payload_data or "assignee_user_id" in payload_data:
        raw_ids = list(payload_data.pop("assignee_ids", None) or [])
        lead = payload_data.get("assignee_user_id")
        if lead and lead not in raw_ids:
            raw_ids.insert(0, lead)
        elif not lead and raw_ids:
            lead = raw_ids[0]
            payload_data["assignee_user_id"] = lead
        _validate_board_assignees_scope(raw_ids, current_user)
        new_assignees = raw_ids

    target_board_id = payload_data.get("board_id") if "board_id" in payload_data else (str(existing["board_id"]) if existing.get("board_id") else None)
    if "board_id" in payload_data and payload_data["board_id"] is not None:
        target_board = await _get_board_or_404(str(payload_data["board_id"]))
        if not await _can_access_board(target_board, current_user):
            raise HTTPException(status_code=403, detail="Нет доступа к выбранной доске")
        if "column_id" not in payload_data:
            cols = await database.fetch_all(
                "SELECT column_id, name FROM tasks_schema.task_board_columns WHERE board_id = :bid ORDER BY position ASC",
                {"bid": str(payload_data["board_id"])},
            )
            if cols:
                st_name = STATUS_TO_COLUMN_NAME.get(payload_data.get("status") or existing["status"], "К выполнению")
                matched = next((c for c in cols if c["name"] == st_name), cols[0])
                payload_data["column_id"] = str(matched["column_id"])

    if "column_id" in payload_data and payload_data["column_id"] is not None:
        if not target_board_id:
            raise HTTPException(status_code=400, detail="Задача не привязана к доске")
        col = await database.fetch_one(
            """SELECT column_id, name FROM tasks_schema.task_board_columns
               WHERE column_id = :cid AND board_id = :bid""",
            {"cid": payload_data["column_id"], "bid": str(target_board_id)},
        )
        if not col:
            raise HTTPException(status_code=400, detail="Колонка не принадлежит доске задачи")
        inferred_status = COLUMN_NAME_TO_STATUS.get(col["name"])
        if inferred_status and "status" not in payload_data:
            payload_data["status"] = inferred_status
    elif "status" in payload_data and target_board_id:
        target_col_name = STATUS_TO_COLUMN_NAME.get(payload_data["status"])
        if target_col_name:
            col = await database.fetch_one(
                """SELECT column_id FROM tasks_schema.task_board_columns
                   WHERE board_id = :bid AND name = :cname""",
                {"bid": str(target_board_id), "cname": target_col_name},
            )
            if col:
                payload_data["column_id"] = str(col["column_id"])

    updates = []
    params: Dict[str, Any] = {"tid": task_id}
    for k, v in payload_data.items():
        if k == "tags":
            clean_tags = [str(t).strip()[:40] for t in (v or []) if str(t).strip()][:12]
            updates.append("tags = CAST(:tags AS jsonb)")
            params["tags"] = json.dumps(clean_tags, ensure_ascii=False)
        else:
            updates.append(f"{k} = :{k}")
            params[k] = v.strip() if isinstance(v, str) else v

    async with database.transaction():
        if updates:
            await database.execute(
                f"UPDATE tasks_schema.tasks SET {', '.join(updates)}, updated_at = now() WHERE task_id = :tid",
                params,
            )
        if new_assignees is not None:
            lead_uid = payload_data.get("assignee_user_id") or (new_assignees[0] if new_assignees else None)
            await _sync_task_assignees(task_id, new_assignees, lead_uid)

    old_board_id = str(existing["board_id"]) if existing.get("board_id") else None
    new_board_id = str(target_board_id) if target_board_id else None
    if old_board_id:
        await _mark_board_preview_dirty(old_board_id)
    if new_board_id and new_board_id != old_board_id:
        await _mark_board_preview_dirty(new_board_id)
    if new_board_id or old_board_id:
        await kafka.publish(
            "crm.tasks.events",
            build_event_envelope(
                event_type="task_updated",
                entity_type="task",
                entity_id=task_id,
                actor_id=current_user.user_id,
                payload={"task_id": task_id, "board_id": new_board_id or old_board_id},
            ),
            key=task_id,
        )

    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    hydrated = await _hydrate_tasks([row])
    return hydrated[0]


@app.delete("/api/tasks/{task_id}")
async def delete_task(task_id: str, current_user: CurrentUser = Depends(get_current_user)):
    row = await database.fetch_one("SELECT * FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    if not await _can_work_task(dict(row), current_user):
        raise HTTPException(status_code=403, detail="Недостаточно прав для удаления этой задачи")
    board_id = str(row["board_id"]) if row["board_id"] else None
    await database.execute("DELETE FROM tasks_schema.tasks WHERE task_id = :tid", {"tid": task_id})
    if board_id:
        await _mark_board_preview_dirty(board_id)
    return {"status": "deleted"}
