import asyncio
import json
import os
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, Dict, List, Literal, Optional, Set

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import AwareDatetime, BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.domain_logic import compute_midpoint_sort_order, rebalance_sort_orders
from microservices.shared.events import KafkaProducerClient, build_event_envelope
from microservices.shared.health import create_health_router
from microservices.shared.security import (
    CurrentUser,
    make_auth_dependency,
    require_any_permission,
    require_permission,
)

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
config = load_config()
database = create_database(config.database_url)
kafka = KafkaProducerClient(config.kafka_bootstrap_servers)
get_current_user = make_auth_dependency(config.jwt_secret_key, config.jwt_algorithm)
_consumer_task: Optional[asyncio.Task] = None


async def _seed_default_pipeline() -> None:
    existing = await database.fetch_one("SELECT pipeline_id FROM deals_schema.pipelines LIMIT 1")
    if existing:
        return
    pid = str(uuid.uuid4())
    await database.execute(
        "INSERT INTO deals_schema.pipelines (pipeline_id, name, is_default) VALUES (:pid, 'Основная воронка', TRUE)",
        {"pid": pid},
    )
    stages = [
        ("Новая / Оформление", 1, "#6a9bf4", "initial", False),
        ("Квалификация", 2, "#f2b544", "normal", True),
        ("Предложение и договор", 3, "#a26cf0", "normal", True),
        ("Успешно", 4, "#2cb98a", "won", False),
        ("Отказ", 5, "#f0524f", "lost", False),
    ]
    for name, pos, color, kind, deletable in stages:
        await database.execute(
            """INSERT INTO deals_schema.pipeline_stages (stage_id, pipeline_id, name, position, color, stage_kind, is_deletable)
               VALUES (:sid, :pid, :name, :pos, :color, :kind, :del)""",
            {"sid": str(uuid.uuid4()), "pid": pid, "name": name, "pos": pos, "color": color, "kind": kind, "del": deletable},
        )


async def _process_user_deactivated_event(event: Dict[str, Any]) -> None:
    event_id = event.get("event_id")
    payload = event.get("payload") or {}
    deactivated_id = payload.get("deactivated_user_id")
    successor_id = payload.get("successor_user_id")
    if not event_id or not deactivated_id:
        return
    async with database.transaction():
        inserted = await database.fetch_one(
            """INSERT INTO deals_schema.processed_events (event_id)
               VALUES (:eid) ON CONFLICT (event_id) DO NOTHING RETURNING event_id""",
            {"eid": event_id},
        )
        if not inserted:
            return
        if successor_id:
            await database.execute(
                """UPDATE deals_schema.deals
                   SET owner_id = :succ, updated_at = now()
                   WHERE owner_id = :old AND closed_at IS NULL AND deleted_at IS NULL""",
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
                group_id="deals-service-users-group",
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
            print(f"[deals_service] Kafka consumer error: {exc}")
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
    await _seed_default_pipeline()
    await kafka.start()
    _consumer_task = asyncio.create_task(_user_events_consumer())
    yield
    if _consumer_task:
        _consumer_task.cancel()
    await kafka.stop()
    await database.disconnect()


app = FastAPI(
    title="CRM Pipelines & Deals Service",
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
app.include_router(create_health_router(database, "deals-service"))


class StageInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str = Field(default="#2cb98a", max_length=16)


class PipelineCreate(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    middle_stages: List[StageInput] = Field(default_factory=list)


class DealCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    subject: str = Field(default="", max_length=500)
    amount: Decimal = Field(default=Decimal("0"), ge=0)
    currency: str = Field(default="RUB", max_length=8)
    pipeline_id: Optional[str] = None
    stage_id: Optional[str] = None
    company_id: Optional[str] = None
    primary_contact_id: Optional[str] = None
    contact_ids: List[str] = Field(default_factory=list)
    owner_id: Optional[str] = None
    contract_url: str = Field(default="", max_length=1000)
    deadline_at: Optional[datetime] = None
    expected_close_date: Optional[date] = None


class DealUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    subject: Optional[str] = Field(default=None, max_length=500)
    amount: Optional[Decimal] = Field(default=None, ge=0)
    currency: Optional[str] = Field(default=None, max_length=8)
    company_id: Optional[str] = None
    owner_id: Optional[str] = None
    contract_url: Optional[str] = Field(default=None, max_length=1000)
    deadline_at: Optional[datetime] = None
    expected_close_date: Optional[date] = None
    primary_contact_id: Optional[str] = None
    contact_ids: Optional[List[str]] = None


class StageUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    color: Optional[str] = Field(default=None, max_length=16)


class StageReorderRequest(BaseModel):
    stage_ids: List[str]


def _allowed_deal_view_owners(user: CurrentUser) -> Optional[Set[str]]:
    """None = видит все сделки компании, иначе множество допустимых owner_id."""
    if user.can("*") or user.can("deals.view_all"):
        return None
    allowed: Set[str] = {user.user_id}
    if user.can("deals.view_department"):
        allowed |= user.own_department_user_ids
    if user.can("deals.view_subdepartments"):
        allowed |= user.subdepartment_user_ids
    return allowed


def _can_work_deal(user: CurrentUser, deal_owner_id: str) -> bool:
    if user.can("*") or user.can("deals.work_all"):
        return True
    oid = str(deal_owner_id)
    if user.can("deals.work_own") and oid == user.user_id:
        return True
    if user.can("deals.work_department") and oid in user.own_department_user_ids:
        return True
    if user.can("deals.work_subdepartments") and oid in user.subdepartment_user_ids:
        return True
    return False


def _require_deal_create(user: CurrentUser) -> None:
    require_permission(user, "deals.work_own")


def _require_deal_modify(user: CurrentUser, deal_owner_id: str) -> None:
    if not _can_work_deal(user, deal_owner_id):
        raise HTTPException(status_code=403, detail="Недостаточно прав для работы с этой сделкой")


class DealMoveRequest(BaseModel):
    stage_id: str
    prev_sort_order: Optional[int] = None
    next_sort_order: Optional[int] = None


class DealDuplicateCheck(BaseModel):
    title: str = ""


class FieldPreferencesRequest(BaseModel):
    visible_fields: List[str]


@app.get("/api/pipelines")
async def list_pipelines(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.view")
    pipes = await database.fetch_all("SELECT * FROM deals_schema.pipelines ORDER BY is_default DESC, created_at")
    stages = await database.fetch_all("SELECT * FROM deals_schema.pipeline_stages ORDER BY position")
    stages_by_pipe: Dict[str, List[Dict[str, Any]]] = {}
    for st in stages:
        stages_by_pipe.setdefault(str(st["pipeline_id"]), []).append(dict(st))

    items = []
    for p in pipes:
        d = dict(p)
        d["stages"] = stages_by_pipe.get(str(p["pipeline_id"]), [])
        items.append(d)
    return {"items": items}


@app.post("/api/pipelines", status_code=201)
async def create_pipeline(body: PipelineCreate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.work")
    pid = str(uuid.uuid4())
    async with database.transaction():
        await database.execute(
            "INSERT INTO deals_schema.pipelines (pipeline_id, name, is_default) VALUES (:pid, :name, FALSE)",
            {"pid": pid, "name": body.name.strip()},
        )
        all_stages = [("Новая / Оформление", "#6a9bf4", "initial", False)]
        for st in body.middle_stages:
            all_stages.append((st.name.strip(), st.color, "normal", True))
        all_stages.append(("Успешно", "#2cb98a", "won", False))
        all_stages.append(("Отказ", "#f0524f", "lost", False))
        for pos, (sname, scolor, skind, sdel) in enumerate(all_stages, start=1):
            await database.execute(
                """INSERT INTO deals_schema.pipeline_stages (stage_id, pipeline_id, name, position, color, stage_kind, is_deletable)
                   VALUES (:sid, :pid, :name, :pos, :color, :kind, :del)""",
                {"sid": str(uuid.uuid4()), "pid": pid, "name": sname, "pos": pos, "color": scolor, "kind": skind, "del": sdel},
            )
    return {"pipeline_id": pid, "name": body.name.strip()}


@app.post("/api/pipelines/{pipeline_id}/stages", status_code=201)
async def add_stage(pipeline_id: str, body: StageInput, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.work")
    won_stage = await database.fetch_one(
        "SELECT position FROM deals_schema.pipeline_stages WHERE pipeline_id = :pid AND stage_kind = 'won'",
        {"pid": pipeline_id},
    )
    insert_pos = int(won_stage["position"]) if won_stage else 2
    async with database.transaction():
        await database.execute(
            """UPDATE deals_schema.pipeline_stages
               SET position = position + 1
               WHERE pipeline_id = :pid AND position >= :pos""",
            {"pid": pipeline_id, "pos": insert_pos},
        )
        sid = str(uuid.uuid4())
        await database.execute(
            """INSERT INTO deals_schema.pipeline_stages (stage_id, pipeline_id, name, position, color, stage_kind, is_deletable)
               VALUES (:sid, :pid, :name, :pos, :color, 'normal', TRUE)""",
            {"sid": sid, "pid": pipeline_id, "name": body.name.strip(), "pos": insert_pos, "color": body.color},
        )
    return {"stage_id": sid, "pipeline_id": pipeline_id, "name": body.name.strip(), "position": insert_pos}


@app.patch("/api/pipelines/{pipeline_id}/stages/{stage_id}")
async def update_stage(pipeline_id: str, stage_id: str, body: StageUpdate, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.work")
    stage = await database.fetch_one(
        "SELECT * FROM deals_schema.pipeline_stages WHERE stage_id = :sid AND pipeline_id = :pid",
        {"sid": stage_id, "pid": pipeline_id},
    )
    if not stage:
        raise HTTPException(status_code=404, detail="Стадия не найдена")
    updates = []
    params: Dict[str, Any] = {"sid": stage_id}
    if body.name is not None:
        updates.append("name = :name")
        params["name"] = body.name.strip()
    if body.color is not None:
        updates.append("color = :color")
        params["color"] = body.color.strip()
    if updates:
        await database.execute(
            f"UPDATE deals_schema.pipeline_stages SET {', '.join(updates)} WHERE stage_id = :sid",
            params,
        )
    updated = await database.fetch_one("SELECT * FROM deals_schema.pipeline_stages WHERE stage_id = :sid", {"sid": stage_id})
    return dict(updated)


@app.put("/api/pipelines/{pipeline_id}/stages/reorder")
async def reorder_stages(pipeline_id: str, body: StageReorderRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.work")
    rows = await database.fetch_all(
        "SELECT stage_id, stage_kind FROM deals_schema.pipeline_stages WHERE pipeline_id = :pid",
        {"pid": pipeline_id},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Воронка не найдена")
    kind_by_id = {str(r["stage_id"]): r["stage_kind"] for r in rows}
    if set(body.stage_ids) != set(kind_by_id.keys()) or len(body.stage_ids) != len(kind_by_id):
        raise HTTPException(status_code=400, detail="Передайте полный список stage_ids воронки без дублей")
    if kind_by_id[body.stage_ids[0]] != "initial":
        raise HTTPException(status_code=400, detail="Начальная стадия должна оставаться первой")
    seen_terminal = False
    for sid in body.stage_ids:
        k = kind_by_id[sid]
        if k in ("won", "lost"):
            seen_terminal = True
        elif seen_terminal:
            raise HTTPException(status_code=400, detail="Промежуточные стадии должны идти до финальных (won/lost)")
    async with database.transaction():
        for pos, sid in enumerate(body.stage_ids, start=1):
            await database.execute(
                "UPDATE deals_schema.pipeline_stages SET position = :pos WHERE stage_id = :sid",
                {"pos": pos, "sid": sid},
            )
    updated = await database.fetch_all(
        "SELECT * FROM deals_schema.pipeline_stages WHERE pipeline_id = :pid ORDER BY position",
        {"pid": pipeline_id},
    )
    return {"items": [dict(r) for r in updated]}


@app.delete("/api/pipelines/{pipeline_id}/stages/{stage_id}")
async def delete_stage(pipeline_id: str, stage_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.work")
    stage = await database.fetch_one(
        "SELECT is_deletable FROM deals_schema.pipeline_stages WHERE stage_id = :sid AND pipeline_id = :pid",
        {"sid": stage_id, "pid": pipeline_id},
    )
    if not stage:
        raise HTTPException(status_code=404, detail="Стадия не найдена")
    if not stage["is_deletable"]:
        raise HTTPException(status_code=400, detail="Системную стадию нельзя удалить")
    deals_count = await database.fetch_val(
        "SELECT COUNT(*) FROM deals_schema.deals WHERE stage_id = :sid AND deleted_at IS NULL",
        {"sid": stage_id},
    )
    if deals_count:
        raise HTTPException(status_code=409, detail="Переместите сделки из стадии перед её удалением")
    await database.execute("DELETE FROM deals_schema.pipeline_stages WHERE stage_id = :sid", {"sid": stage_id})
    return {"status": "deleted"}


@app.delete("/api/pipelines/{pipeline_id}")
async def delete_pipeline(pipeline_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "pipelines.work")
    pipeline = await database.fetch_one(
        "SELECT pipeline_id, is_default FROM deals_schema.pipelines WHERE pipeline_id = :pid",
        {"pid": pipeline_id},
    )
    if not pipeline:
        raise HTTPException(status_code=404, detail="Воронка не найдена")
    if pipeline["is_default"]:
        raise HTTPException(status_code=400, detail="Основную воронку нельзя удалить")
    deals_count = await database.fetch_val(
        "SELECT COUNT(*) FROM deals_schema.deals WHERE pipeline_id = :pid AND deleted_at IS NULL",
        {"pid": pipeline_id},
    )
    if deals_count:
        raise HTTPException(status_code=409, detail="Удалите или перенесите активные сделки перед удалением воронки")
    async with database.transaction():
        await database.execute("DELETE FROM deals_schema.deals WHERE pipeline_id = :pid", {"pid": pipeline_id})
        await database.execute("DELETE FROM deals_schema.pipeline_stages WHERE pipeline_id = :pid", {"pid": pipeline_id})
        await database.execute("DELETE FROM deals_schema.pipelines WHERE pipeline_id = :pid", {"pid": pipeline_id})
    return {"status": "deleted"}


DEAL_SORT_COLUMNS = {
    "title": 'lower(d.title COLLATE "ru-x-icu")',
    "pipeline": 'lower(p.name COLLATE "ru-x-icu")',
    "stage": 'lower(s.name COLLATE "ru-x-icu")',
    "amount": "d.amount",
    "deadline": "d.deadline_at",
    "owner": """lower((CAST(:owner_names AS jsonb) ->> CAST(d.owner_id AS text)) COLLATE "ru-x-icu")""",
}

DEAL_LIST_TABLES = """
    FROM deals_schema.deals d
    JOIN deals_schema.pipeline_stages s ON s.stage_id = d.stage_id
    JOIN deals_schema.pipelines p ON p.pipeline_id = d.pipeline_id
"""

DEAL_SEARCH_CONDITION = """
    (
        concat_ws(' ', d.title, d.subject, p.name, s.name,
            CASE WHEN d.deadline_at < now() AND d.closed_at IS NULL THEN 'Просрочено:' END,
            concat_ws(' ', to_char(local_deadline, 'FMDD'),
                (ARRAY['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'])
                    [extract(month FROM local_deadline)::integer],
                to_char(local_deadline, 'YYYY "г."')
            ),
            to_char(local_deadline, 'DD.MM.YYYY'), to_char(local_deadline, 'YYYY-MM-DD')
        ) COLLATE "ru-x-icu" ILIKE :search
        OR concat_ws(' ', concat(trim_scale(d.amount), d.currency), concat(d.amount, d.currency),
            CASE WHEN d.currency = 'RUB' THEN concat(trim_scale(d.amount), '₽ ', d.amount, '₽') END
        ) ILIKE :amount_search
    )
"""


def _search_pattern(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


async def _owner_names_for_sort(authorization: str | None) -> dict[str, str]:
    auth_url = os.getenv("AUTH_SERVICE_URL", "").strip().rstrip("/")
    if not auth_url or not authorization:
        raise HTTPException(status_code=503, detail="Справочник сотрудников временно недоступен")
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(f"{auth_url}/api/users", headers={"Authorization": authorization})
            response.raise_for_status()
    except httpx.HTTPError as error:
        raise HTTPException(status_code=503, detail="Справочник сотрудников временно недоступен") from error
    return {item["user_id"]: item["full_name"] for item in response.json()["items"] if item.get("full_name")}


def _deal_visibility(user: CurrentUser) -> tuple[list[str], dict[str, Any]]:
    clauses = ["d.deleted_at IS NULL"]
    params: Dict[str, Any] = {}
    allowed_owners = _allowed_deal_view_owners(user)
    if allowed_owners is not None:
        for index, owner in enumerate(sorted(allowed_owners)):
            params[f"vo{index}"] = owner
        placeholders = ", ".join(f":{key}" for key in params)
        clauses.append(f"d.owner_id IN ({placeholders})")
    return clauses, params


@app.get("/api/deals/filter-options")
async def list_deal_filter_options(current_user: CurrentUser = Depends(get_current_user)):
    clauses, params = _deal_visibility(current_user)
    rows = await database.fetch_all(
        f"""SELECT DISTINCT p.pipeline_id, p.name AS pipeline_name, s.stage_id, s.name AS stage_name
            {DEAL_LIST_TABLES}
            WHERE {' AND '.join(clauses)}""",
        params,
    )
    return {"items": [dict(row) for row in rows]}


@app.get("/api/deals")
async def list_deals(
    pipeline_id: Optional[uuid.UUID] = None,
    stage_id: Optional[uuid.UUID] = None,
    owner_id: Optional[uuid.UUID] = None,
    status: Optional[str] = None,
    overdue: bool = False,
    q: str = "",
    search_timezone: Annotated[str, Query(max_length=80)] = "UTC",
    amount_min: Annotated[Decimal | None, Query(ge=0, max_digits=14, decimal_places=2)] = None,
    amount_max: Annotated[Decimal | None, Query(ge=0, max_digits=14, decimal_places=2)] = None,
    deadline_from: AwareDatetime | None = None,
    deadline_to: AwareDatetime | None = None,
    sort_by: Literal["title", "pipeline", "stage", "amount", "deadline", "owner"] | None = None,
    sort_dir: Literal["asc", "desc"] = "asc",
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: CurrentUser = Depends(get_current_user),
    authorization: Annotated[str | None, Header()] = None,
):
    if amount_min is not None and amount_max is not None and amount_min > amount_max:
        raise HTTPException(status_code=422, detail="Минимальная сумма больше максимальной")
    if deadline_from is not None and deadline_to is not None and deadline_from >= deadline_to:
        raise HTTPException(status_code=422, detail="Начало периода должно предшествовать его концу")

    clauses, params = _deal_visibility(current_user)
    params.update(limit=limit, offset=offset)
    tables = DEAL_LIST_TABLES

    if pipeline_id:
        clauses.append("d.pipeline_id = :pid")
        params["pid"] = str(pipeline_id)
    if stage_id:
        clauses.append("d.stage_id = :sid")
        params["sid"] = str(stage_id)
    if owner_id:
        clauses.append("d.owner_id = :oid")
        params["oid"] = str(owner_id)
    if status == "open":
        clauses.append("s.stage_kind IN ('initial', 'normal')")
    elif status in ("won", "lost"):
        clauses.append("s.stage_kind = :skind")
        params["skind"] = status
    if overdue:
        clauses.append("d.deadline_at IS NOT NULL AND d.deadline_at < now() AND d.closed_at IS NULL")
    search = q.strip()
    if search:
        tables += """
            CROSS JOIN LATERAL (
                SELECT d.deadline_at AT TIME ZONE (
                    SELECT COALESCE(max(name), 'UTC') FROM pg_timezone_names WHERE name = :search_timezone
                ) AS local_deadline
            ) AS dates
        """
        clauses.append(DEAL_SEARCH_CONDITION)
        params.update(
            search=_search_pattern(search),
            amount_search=_search_pattern("".join(search.replace(",", ".").split())),
            search_timezone=search_timezone,
        )

    for key, condition, value in (
        ("amount_min", "d.amount >= :amount_min", amount_min),
        ("amount_max", "d.amount <= :amount_max", amount_max),
        ("deadline_from", "d.deadline_at >= :deadline_from", deadline_from),
        ("deadline_to", "d.deadline_at < :deadline_to", deadline_to),
    ):
        if value is not None:
            clauses.append(condition)
            params[key] = value

    order_by = "d.sort_order ASC, d.updated_at DESC"
    if sort_by:
        if sort_by == "owner":
            params["owner_names"] = json.dumps(await _owner_names_for_sort(authorization))
        direction = "DESC" if sort_dir == "desc" else "ASC"
        order_by = f"{DEAL_SORT_COLUMNS[sort_by]} {direction} NULLS LAST"
    rows = await database.fetch_all(
        f"""SELECT d.*, s.name AS stage_name, s.stage_kind, s.color AS stage_color, p.name AS pipeline_name
            {tables}
            WHERE {' AND '.join(clauses)}
            ORDER BY {order_by}, d.deal_id ASC
            LIMIT :limit OFFSET :offset""",
        params,
    )
    items = []
    for r in rows:
        item = dict(r)
        item["amount"] = str(item["amount"])
        items.append(item)
    return {"items": items}


@app.post("/api/deals/check-duplicates")
async def check_deal_duplicates(body: DealDuplicateCheck, current_user: CurrentUser = Depends(get_current_user)):
    require_any_permission(
        current_user,
        "deals.work_own",
        "pipelines.view",
        "deals.view_department",
        "deals.view_subdepartments",
        "deals.view_all",
    )
    if not body.title.strip():
        return {"duplicates": []}
    rows = await database.fetch_all(
        """SELECT deal_id, title, amount, currency
           FROM deals_schema.deals
           WHERE deleted_at IS NULL AND LOWER(title) = :title
           LIMIT 10""",
        {"title": body.title.strip().lower()},
    )
    return {"duplicates": [dict(r) for r in rows]}


@app.post("/api/deals", status_code=201)
async def create_deal(body: DealCreate, current_user: CurrentUser = Depends(get_current_user)):
    _require_deal_create(current_user)

    pipeline_id = body.pipeline_id
    if not pipeline_id:
        default_pipe = await database.fetch_one(
            "SELECT pipeline_id FROM deals_schema.pipelines ORDER BY is_default DESC, created_at LIMIT 1"
        )
        if not default_pipe:
            raise HTTPException(status_code=400, detail="Нет ни одной воронки")
        pipeline_id = str(default_pipe["pipeline_id"])

    stage_id = body.stage_id
    if not stage_id:
        initial_stage = await database.fetch_one(
            """SELECT stage_id, name, stage_kind FROM deals_schema.pipeline_stages
               WHERE pipeline_id = :pid ORDER BY position LIMIT 1""",
            {"pid": pipeline_id},
        )
        if not initial_stage:
            raise HTTPException(status_code=400, detail="В воронке нет стадий")
        stage_id = str(initial_stage["stage_id"])
        stage_name = initial_stage["name"]
        stage_kind = initial_stage["stage_kind"]
    else:
        stage_row = await database.fetch_one(
            "SELECT stage_id, name, stage_kind FROM deals_schema.pipeline_stages WHERE stage_id = :sid AND pipeline_id = :pid",
            {"sid": stage_id, "pid": pipeline_id},
        )
        if not stage_row:
            raise HTTPException(status_code=400, detail="Стадия не принадлежит выбранной воронке")
        stage_name = stage_row["name"]
        stage_kind = stage_row["stage_kind"]

    max_order = await database.fetch_val(
        "SELECT COALESCE(MAX(sort_order), 0) FROM deals_schema.deals WHERE stage_id = :sid AND deleted_at IS NULL",
        {"sid": stage_id},
    )
    sort_order = int(max_order or 0) + 1000
    deal_id = str(uuid.uuid4())
    owner_id = body.owner_id or current_user.user_id
    if owner_id != current_user.user_id and not _can_work_deal(current_user, owner_id):
        raise HTTPException(status_code=403, detail="Недостаточно прав для создания сделки на этого сотрудника")
    closed_at = datetime.now(timezone.utc) if stage_kind in ("won", "lost") else None

    async with database.transaction():
        await database.execute(
            """INSERT INTO deals_schema.deals (
                   deal_id, title, subject, amount, currency, pipeline_id, stage_id,
                   company_id, owner_id, contract_url, deadline_at, expected_close_date, closed_at, sort_order
               ) VALUES (
                   :did, :title, :subject, :amount, :currency, :pid, :sid,
                   :cid, :oid, :curl, :deadline, :exp_date, :closed, :sorder
               )""",
            {
                "did": deal_id,
                "title": body.title.strip(),
                "subject": body.subject.strip(),
                "amount": body.amount,
                "currency": body.currency,
                "pid": pipeline_id,
                "sid": stage_id,
                "cid": body.company_id,
                "oid": owner_id,
                "curl": body.contract_url.strip(),
                "deadline": body.deadline_at,
                "exp_date": body.expected_close_date,
                "closed": closed_at,
                "sorder": sort_order,
            },
        )
        seen_contacts = set()
        if body.primary_contact_id:
            seen_contacts.add(body.primary_contact_id)
            await database.execute(
                """INSERT INTO deals_schema.deal_contacts (deal_id, contact_id, is_primary)
                   VALUES (:did, :cid, TRUE) ON CONFLICT DO NOTHING""",
                {"did": deal_id, "cid": body.primary_contact_id},
            )
        for cid in body.contact_ids:
            if cid not in seen_contacts:
                seen_contacts.add(cid)
                await database.execute(
                    """INSERT INTO deals_schema.deal_contacts (deal_id, contact_id, is_primary)
                       VALUES (:did, :cid, FALSE) ON CONFLICT DO NOTHING""",
                    {"did": deal_id, "cid": cid},
                )

    await kafka.publish(
        "crm.deals.events",
        build_event_envelope(
            event_type="deal_created",
            entity_type="deal",
            entity_id=deal_id,
            actor_id=current_user.user_id,
            payload={
                "deal_id": deal_id,
                "deal_title": body.title.strip(),
                "pipeline_id": pipeline_id,
                "stage_id": stage_id,
                "stage_name": stage_name,
                "amount": str(body.amount),
                "actor_name": current_user.full_name,
            },
        ),
        key=deal_id,
    )
    row = await database.fetch_one("SELECT * FROM deals_schema.deals WHERE deal_id = :did", {"did": deal_id})
    res = dict(row)
    res["amount"] = str(res["amount"])
    return res


@app.get("/api/deals/preferences/fields")
async def get_field_preferences(current_user: CurrentUser = Depends(get_current_user)):
    row = await database.fetch_one(
        "SELECT visible_fields FROM deals_schema.deal_field_preferences WHERE user_id = :uid",
        {"uid": current_user.user_id},
    )
    if not row:
        return {"visible_fields": ["subject", "amount", "deadline_at", "company_id", "contract_url"]}
    fields = row["visible_fields"]
    if isinstance(fields, str):
        fields = json.loads(fields)
    return {"visible_fields": fields}


@app.put("/api/deals/preferences/fields")
async def save_field_preferences(body: FieldPreferencesRequest, current_user: CurrentUser = Depends(get_current_user)):
    await database.execute(
        """INSERT INTO deals_schema.deal_field_preferences (user_id, visible_fields, updated_at)
           VALUES (:uid, CAST(:fields AS jsonb), now())
           ON CONFLICT (user_id) DO UPDATE SET visible_fields = EXCLUDED.visible_fields, updated_at = now()""",
        {"uid": current_user.user_id, "fields": json.dumps(body.visible_fields)},
    )
    return {"visible_fields": body.visible_fields}


@app.get("/api/deals/{deal_id}")
async def get_deal(deal_id: str, current_user: CurrentUser = Depends(get_current_user)):
    row = await database.fetch_one(
        """SELECT d.*, s.name AS stage_name, s.stage_kind, s.color AS stage_color, p.name AS pipeline_name
           FROM deals_schema.deals d
           JOIN deals_schema.pipeline_stages s ON s.stage_id = d.stage_id
           JOIN deals_schema.pipelines p ON p.pipeline_id = d.pipeline_id
           WHERE d.deal_id = :did AND d.deleted_at IS NULL""",
        {"did": deal_id},
    )
    if not row:
        raise HTTPException(status_code=404, detail="Сделка не найдена")
    allowed_owners = _allowed_deal_view_owners(current_user)
    if allowed_owners is not None and str(row["owner_id"]) not in allowed_owners:
        raise HTTPException(status_code=403, detail="Нет доступа к этой сделке")
    contacts = await database.fetch_all(
        "SELECT contact_id, is_primary, role_in_deal FROM deals_schema.deal_contacts WHERE deal_id = :did",
        {"did": deal_id},
    )
    res = dict(row)
    res["amount"] = str(res["amount"])
    res["contacts"] = [
        {"contact_id": str(c["contact_id"]), "is_primary": c["is_primary"], "role_in_deal": c["role_in_deal"]}
        for c in contacts
    ]
    return res


@app.patch("/api/deals/{deal_id}")
async def update_deal(deal_id: str, body: DealUpdate, current_user: CurrentUser = Depends(get_current_user)):
    existing = await database.fetch_one(
        "SELECT * FROM deals_schema.deals WHERE deal_id = :did AND deleted_at IS NULL",
        {"did": deal_id},
    )
    if not existing:
        raise HTTPException(status_code=404, detail="Сделка не найдена")
    _require_deal_modify(current_user, str(existing["owner_id"]))

    if body.owner_id is not None and body.owner_id != str(existing["owner_id"]) and not _can_work_deal(current_user, body.owner_id):
        raise HTTPException(status_code=403, detail="Недостаточно прав для переназначения ответственного на этого сотрудника")

    payload_data = body.model_dump(exclude_unset=True)
    primary_contact_id_set = "primary_contact_id" in payload_data
    contact_ids_set = "contact_ids" in payload_data
    primary_contact_id = payload_data.pop("primary_contact_id", None)
    contact_ids = payload_data.pop("contact_ids", None)

    updates = []
    params: Dict[str, Any] = {"did": deal_id}
    changed_fields: Dict[str, Any] = {}
    for field_name, value in payload_data.items():
        updates.append(f"{field_name} = :{field_name}")
        params[field_name] = value.strip() if isinstance(value, str) else value
        changed_fields[field_name] = str(value) if isinstance(value, (Decimal, date, datetime)) else value

    async with database.transaction():
        if updates:
            await database.execute(
                f"UPDATE deals_schema.deals SET {', '.join(updates)}, updated_at = now() WHERE deal_id = :did",
                params,
            )
        if primary_contact_id_set:
            await database.execute(
                "UPDATE deals_schema.deal_contacts SET is_primary = FALSE WHERE deal_id = :did",
                {"did": deal_id},
            )
            if primary_contact_id:
                await database.execute(
                    """INSERT INTO deals_schema.deal_contacts (deal_id, contact_id, is_primary)
                       VALUES (:did, :cid, TRUE)
                       ON CONFLICT (deal_id, contact_id) DO UPDATE SET is_primary = TRUE""",
                    {"did": deal_id, "cid": primary_contact_id},
                )
            changed_fields["primary_contact_id"] = primary_contact_id
        if contact_ids_set and contact_ids is not None:
            await database.execute(
                "DELETE FROM deals_schema.deal_contacts WHERE deal_id = :did AND is_primary = FALSE",
                {"did": deal_id},
            )
            for cid in contact_ids:
                if cid and cid != primary_contact_id:
                    await database.execute(
                        """INSERT INTO deals_schema.deal_contacts (deal_id, contact_id, is_primary)
                           VALUES (:did, :cid, FALSE) ON CONFLICT DO NOTHING""",
                        {"did": deal_id, "cid": cid},
                    )
            changed_fields["contact_ids"] = contact_ids

    if changed_fields:
        await kafka.publish(
            "crm.deals.events",
            build_event_envelope(
                event_type="deal_updated",
                entity_type="deal",
                entity_id=deal_id,
                actor_id=current_user.user_id,
                payload={"deal_title": body.title or existing["title"], "changes": changed_fields, "actor_name": current_user.full_name},
            ),
            key=deal_id,
        )
    return await get_deal(deal_id, current_user)


@app.patch("/api/deals/{deal_id}/move")
async def move_deal(deal_id: str, body: DealMoveRequest, current_user: CurrentUser = Depends(get_current_user)):
    deal = await database.fetch_one(
        """SELECT d.deal_id, d.title, d.owner_id, d.pipeline_id, d.stage_id, s.name AS from_stage_name
           FROM deals_schema.deals d
           JOIN deals_schema.pipeline_stages s ON s.stage_id = d.stage_id
           WHERE d.deal_id = :did AND d.deleted_at IS NULL""",
        {"did": deal_id},
    )
    if not deal:
        raise HTTPException(status_code=404, detail="Сделка не найдена")
    _require_deal_modify(current_user, str(deal["owner_id"]))

    target_stage = await database.fetch_one(
        "SELECT stage_id, name, stage_kind FROM deals_schema.pipeline_stages WHERE stage_id = :sid AND pipeline_id = :pid",
        {"sid": body.stage_id, "pid": str(deal["pipeline_id"])},
    )
    if not target_stage:
        raise HTTPException(status_code=400, detail="Целевая стадия не относится к воронке сделки")

    new_order = compute_midpoint_sort_order(body.prev_sort_order, body.next_sort_order)
    async with database.transaction():
        if new_order is None:
            col_rows = await database.fetch_all(
                """SELECT deal_id FROM deals_schema.deals
                   WHERE stage_id = :sid AND deleted_at IS NULL AND deal_id <> :did
                   ORDER BY sort_order ASC""",
                {"sid": body.stage_id, "did": deal_id},
            )
            rebalanced = rebalance_sort_orders([str(r["deal_id"]) for r in col_rows])
            for item_id, ord_val in rebalanced.items():
                await database.execute(
                    "UPDATE deals_schema.deals SET sort_order = :ord WHERE deal_id = :did",
                    {"ord": ord_val, "did": item_id},
                )
            new_order = (len(col_rows) + 1) * 1000

        closed_at = datetime.now(timezone.utc) if target_stage["stage_kind"] in ("won", "lost") else None
        await database.execute(
            """UPDATE deals_schema.deals
               SET stage_id = :sid, sort_order = :sord, closed_at = :closed, updated_at = now()
               WHERE deal_id = :did""",
            {"sid": body.stage_id, "sord": new_order, "closed": closed_at, "did": deal_id},
        )

    await kafka.publish(
        "crm.deals.events",
        build_event_envelope(
            event_type="deal_stage_changed",
            entity_type="deal",
            entity_id=deal_id,
            actor_id=current_user.user_id,
            payload={
                "deal_id": deal_id,
                "deal_title": deal["title"],
                "pipeline_id": str(deal["pipeline_id"]),
                "from_stage_id": str(deal["stage_id"]),
                "from_stage_name": deal["from_stage_name"],
                "to_stage_id": body.stage_id,
                "to_stage_name": target_stage["name"],
                "actor_name": current_user.full_name,
            },
        ),
        key=deal_id,
    )
    return await get_deal(deal_id, current_user)


@app.delete("/api/deals/{deal_id}")
async def delete_deal(deal_id: str, current_user: CurrentUser = Depends(get_current_user)):
    existing = await database.fetch_one(
        "SELECT owner_id FROM deals_schema.deals WHERE deal_id = :did AND deleted_at IS NULL",
        {"did": deal_id},
    )
    if not existing:
        raise HTTPException(status_code=404, detail="Сделка не найдена")
    _require_deal_modify(current_user, str(existing["owner_id"]))
    await database.execute(
        "UPDATE deals_schema.deals SET deleted_at = now() WHERE deal_id = :did AND deleted_at IS NULL",
        {"did": deal_id},
    )
    return {"status": "deleted"}
