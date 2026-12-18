import asyncio
import json
import os
import re
import secrets
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from microservices.shared.config import load_config
from microservices.shared.db import apply_schema_file, create_database
from microservices.shared.domain_logic import (
    DepartmentNode,
    compute_department_scopes,
    expand_permissions,
    resolve_hierarchy_successor,
)
from microservices.shared.events import KafkaProducerClient, build_event_envelope
from microservices.shared.health import create_health_router
from microservices.shared.security import (
    CurrentUser,
    create_access_token,
    hash_password,
    make_auth_dependency,
    merge_permissions,
    require_permission,
    verify_password,
)

from .invite_delivery import DeliveryChannel, deliver_invite, public_invite_url
from .profile_fields import PUBLIC_PROFILE_FIELDS, REQUIRED_WORK_PROFILE_FIELDS, ProfileDetails, ProfileField

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
MAX_FAILED_ATTEMPTS = 5
DELETED_USER_RETENTION = timedelta(days=7)
LOCK_DURATION_MINUTES = 10
MAX_AVATAR_LEN = 450_000
ALLOWED_AVATAR_PREFIXES = ("data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,")
FIRST_ADMIN_EMAIL = os.getenv("FIRST_ADMIN_EMAIL", "admin@company.local").strip().lower()
BASIC_EMPLOYEE_ROLE_ID = "d14900e4-23ca-4a4d-990a-41b88f21cd0c"
BASIC_EMPLOYEE_PERMISSIONS = {
    "tasks.work_own": True,
    "boards.view": True,
    "pipelines.view": True,
    "deals.work_own": True,
    "contacts.view": True,
}

ROLE_PRESETS = [
    (
        "Полный доступ",
        "Системный профиль для Администратора и Директора компании — полный доступ ко всем разделам и правам",
        True,
        {"*": True},
    ),
    (
        "Руководитель отдела",
        "Работа с задачами и сделками своего и дочерних отделов, настройка воронок, досок и приглашения",
        False,
        {
            "tasks.view_department": True,
            "tasks.view_subdepartments": True,
            "tasks.work_own": True,
            "tasks.work_department": True,
            "tasks.work_subdepartments": True,
            "tasks.assign_other_departments": True,
            "boards.view": True,
            "boards.create": True,
            "boards.work": True,
            "pipelines.view": True,
            "pipelines.work": True,
            "deals.view_department": True,
            "deals.view_subdepartments": True,
            "deals.work_own": True,
            "deals.work_department": True,
            "deals.work_subdepartments": True,
            "contacts.view": True,
            "contacts.work": True,
            "users.invite": True,
        },
    ),
    (
        "Менеджер",
        "Работа со своими задачами и сделками, просмотр воронок, досок и клиентов",
        False,
        {
            "tasks.work_own": True,
            "boards.view": True,
            "pipelines.view": True,
            "deals.work_own": True,
            "contacts.view": True,
            "contacts.work": True,
        },
    ),
]

config = load_config(require_pepper=True)
database = create_database(config.database_url)
kafka = KafkaProducerClient(config.kafka_bootstrap_servers)


async def _load_user_context(user_id: str, *, include_inactive: bool = False) -> Optional[Dict[str, Any]]:
    user_row = await database.fetch_one(
        """SELECT user_id, email, full_name, avatar, is_active, token_version
           FROM auth_schema.users
           WHERE user_id = :uid AND deleted_at IS NULL""",
        {"uid": user_id},
    )
    if not user_row or (not include_inactive and not user_row["is_active"]):
        return None

    dept_rows = await database.fetch_all(
        """SELECT DISTINCT d.department_id, d.name
           FROM auth_schema.departments d
           LEFT JOIN auth_schema.user_departments ud
             ON ud.department_id = d.department_id AND ud.user_id = :uid
           WHERE ud.user_id = :uid OR d.head_user_id = :uid""",
        {"uid": user_id},
    )
    department_ids = [str(row["department_id"]) for row in dept_rows]
    departments = [{"department_id": str(row["department_id"]), "name": row["name"]} for row in dept_rows]

    direct_role_rows = await database.fetch_all(
        """SELECT r.role_id, r.name, r.permissions
           FROM auth_schema.roles r
           JOIN auth_schema.user_roles ur ON ur.role_id = r.role_id
           WHERE ur.user_id = :uid""",
        {"uid": user_id},
    )
    dept_role_rows = []
    if department_ids:
        placeholders = ", ".join(f":d{i}" for i in range(len(department_ids)))
        dparams = {f"d{i}": did for i, did in enumerate(department_ids)}
        dept_role_rows = await database.fetch_all(
            f"""SELECT DISTINCT r.role_id, r.name, r.permissions
                FROM auth_schema.roles r
                JOIN auth_schema.department_roles dr ON dr.role_id = r.role_id
                WHERE dr.department_id IN ({placeholders})""",
            dparams,
        )

    parsed_perms = []
    role_ids = []
    roles = []
    seen_roles = set()
    direct_role_ids = [str(row["role_id"]) for row in direct_role_rows]
    for row in [*direct_role_rows, *dept_role_rows]:
        perms = row["permissions"]
        if isinstance(perms, str):
            perms = json.loads(perms)
        parsed_perms.append(perms)
        rid = str(row["role_id"])
        if rid not in seen_roles:
            seen_roles.add(rid)
            role_ids.append(rid)
            roles.append({"role_id": rid, "name": row["name"]})

    director_id = await database.fetch_val("SELECT director_user_id FROM auth_schema.company_settings WHERE id = 1")
    if (director_id and str(director_id) == str(user_id)) or user_row["email"].strip().lower() == FIRST_ADMIN_EMAIL:
        parsed_perms.append({"*": True})

    merged_perms = expand_permissions(merge_permissions(parsed_perms))

    return {
        "user_id": str(user_row["user_id"]),
        "email": user_row["email"],
        "full_name": user_row["full_name"],
        "avatar": user_row["avatar"],
        "is_active": user_row["is_active"],
        "token_version": int(user_row["token_version"]),
        "permissions": merged_perms,
        "role_ids": role_ids,
        "direct_role_ids": direct_role_ids,
        "department_ids": department_ids,
        "roles": roles,
        "departments": departments,
    }


async def _verify_jwt_against_db(payload: Dict[str, Any]) -> Optional[CurrentUser]:
    ctx = await _load_user_context(str(payload["sub"]))
    if not ctx:
        return None
    if int(payload.get("tv", -1)) != ctx["token_version"]:
        return None
    return CurrentUser(
        user_id=ctx["user_id"],
        email=ctx["email"],
        full_name=ctx["full_name"],
        token_version=ctx["token_version"],
        permissions=ctx["permissions"],
        role_ids=ctx["role_ids"],
        department_ids=ctx["department_ids"],
    )


get_current_user = make_auth_dependency(
    config.jwt_secret_key,
    config.jwt_algorithm,
    verify_user_hook=_verify_jwt_against_db,
)


async def _seed_defaults() -> None:
    # Мигрируем старую роль «Администратор» в «Полный доступ» при её наличии.
    full_role = await database.fetch_one("SELECT role_id FROM auth_schema.roles WHERE name = 'Полный доступ'")
    old_admin_role = await database.fetch_one("SELECT role_id FROM auth_schema.roles WHERE name = 'Администратор'")
    full_name, full_desc, full_sys, full_perms = ROLE_PRESETS[0]
    if old_admin_role and not full_role:
        await database.execute(
            """UPDATE auth_schema.roles
               SET name = :name, description = :desc, is_system = TRUE, permissions = CAST(:perms AS jsonb)
               WHERE role_id = :rid""",
            {"rid": str(old_admin_role["role_id"]), "name": full_name, "desc": full_desc, "perms": json.dumps(full_perms)},
        )
    else:
        await database.execute(
            """INSERT INTO auth_schema.roles (name, description, is_system, permissions)
               VALUES (:name, :desc, :is_sys, CAST(:perms AS jsonb))
               ON CONFLICT (name) DO NOTHING""",
            {"name": full_name, "desc": full_desc, "is_sys": full_sys, "perms": json.dumps(full_perms)},
        )

    await database.execute(
        """INSERT INTO auth_schema.roles (role_id, name, description, is_system, permissions)
           VALUES (
               :rid,
               CASE WHEN EXISTS (SELECT 1 FROM auth_schema.roles WHERE name = :name AND role_id <> :rid)
                    THEN :alternate_name ELSE :name END,
               :description, TRUE, CAST(:permissions AS jsonb)
           )
           ON CONFLICT (role_id) DO UPDATE
               SET description = EXCLUDED.description, is_system = TRUE, permissions = EXCLUDED.permissions""",
        {
            "rid": BASIC_EMPLOYEE_ROLE_ID,
            "name": "Базовый доступ",
            "alternate_name": f"Базовый доступ ({BASIC_EMPLOYEE_ROLE_ID[:8]})",
            "description": "Свои задачи и сделки, просмотр доступных досок, воронок и клиентов",
            "permissions": json.dumps(BASIC_EMPLOYEE_PERMISSIONS),
        },
    )

    # Шаблонные редактируемые роли по умолчанию (Руководитель отдела, Менеджер)
    has_editable_roles = await database.fetch_val("SELECT COUNT(*) FROM auth_schema.roles WHERE is_system = FALSE")
    old_sys_templates = await database.fetch_val(
        "SELECT COUNT(*) FROM auth_schema.roles WHERE name IN ('Руководитель отдела', 'Менеджер') AND is_system = TRUE"
    )
    if not has_editable_roles or old_sys_templates:
        for name, desc, is_sys, perms in ROLE_PRESETS[1:]:
            existing = await database.fetch_one("SELECT role_id, is_system, permissions FROM auth_schema.roles WHERE name = :name", {"name": name})
            if not existing:
                await database.execute(
                    """INSERT INTO auth_schema.roles (name, description, is_system, permissions)
                       VALUES (:name, :desc, FALSE, CAST(:perms AS jsonb))
                       ON CONFLICT (name) DO NOTHING""",
                    {"name": name, "desc": desc, "perms": json.dumps(perms)},
                )
            elif existing["is_system"]:
                await database.execute(
                    """UPDATE auth_schema.roles
                       SET is_system = FALSE, description = :desc, permissions = CAST(:perms AS jsonb)
                       WHERE role_id = :rid""",
                    {"rid": str(existing["role_id"]), "desc": desc, "perms": json.dumps(perms)},
                )

    existing_user = await database.fetch_one("SELECT user_id FROM auth_schema.users LIMIT 1")
    if existing_user:
        return

    admin_password = os.getenv("FIRST_ADMIN_PASSWORD", "").strip()
    admin_name = os.getenv("FIRST_ADMIN_NAME", "Администратор").strip()

    if not admin_password:
        if config.app_env == "production":
            print("[auth_service] FIRST_ADMIN_PASSWORD is empty; bootstrap admin skipped.")
            return
        admin_password = "Admin123!ChangeMe"

    pwd_hash = await asyncio.to_thread(hash_password, admin_password, config.password_pepper)
    admin_id = str(uuid.uuid4())
    await database.execute(
        """INSERT INTO auth_schema.users (user_id, email, full_name, password_hash)
           VALUES (:uid, :email, :name, :pwd)
           ON CONFLICT (email) DO NOTHING""",
        {"uid": admin_id, "email": FIRST_ADMIN_EMAIL, "name": admin_name, "pwd": pwd_hash},
    )

    admin_role = await database.fetch_one(
        "SELECT role_id FROM auth_schema.roles WHERE name = 'Полный доступ'"
    )
    if admin_role:
        await database.execute(
            """INSERT INTO auth_schema.user_roles (user_id, role_id)
               VALUES (:uid, :rid) ON CONFLICT DO NOTHING""",
            {"uid": admin_id, "rid": str(admin_role["role_id"])},
        )

    await database.execute(
        """INSERT INTO auth_schema.company_settings (id, director_user_id)
           VALUES (1, :uid) ON CONFLICT (id) DO NOTHING""",
        {"uid": admin_id},
    )


async def _flush_outbox_once() -> None:
    pending = await database.fetch_all(
        """SELECT event_id, topic, partition_key, payload
           FROM auth_schema.outbox_events
           WHERE status = 'pending'
           ORDER BY created_at ASC
           LIMIT 20"""
    )
    for row in pending:
        eid = str(row["event_id"])
        payload = row["payload"]
        if isinstance(payload, str):
            payload = json.loads(payload)
        sent = await kafka.publish(row["topic"], payload, key=row["partition_key"] or None)
        if sent:
            await database.execute(
                "UPDATE auth_schema.outbox_events SET status = 'sent', sent_at = now() WHERE event_id = :eid",
                {"eid": eid},
            )
        else:
            await database.execute(
                """UPDATE auth_schema.outbox_events
                   SET attempts = attempts + 1, last_error = 'Kafka publish failed'
                   WHERE event_id = :eid""",
                {"eid": eid},
            )


async def _outbox_relay_loop() -> None:
    while True:
        try:
            await _flush_outbox_once()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[auth_service] Outbox relay error: {exc}")
        await asyncio.sleep(5)


async def _purge_deleted_users() -> None:
    await database.execute(
        """DELETE FROM auth_schema.users
           WHERE deleted_at IS NOT NULL AND deleted_at <= now() - CAST(:retention AS interval)""",
        {"retention": DELETED_USER_RETENTION},
    )


async def _deleted_users_cleanup_loop() -> None:
    while True:
        await asyncio.sleep(60)
        try:
            await _purge_deleted_users()
        except Exception as exc:
            print(f"[auth_service] Deleted users cleanup error: {exc}")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await database.connect()
    await apply_schema_file(database, SCHEMA_PATH)
    await _purge_deleted_users()
    await _seed_defaults()
    await kafka.start()
    tasks = [asyncio.create_task(_outbox_relay_loop()), asyncio.create_task(_deleted_users_cleanup_loop())]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await kafka.stop()
        await database.disconnect()


app = FastAPI(
    title="CRM Auth & Org Service",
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
app.include_router(create_health_router(database, "auth-service"))


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=255)


class EmployeeAssignments(BaseModel):
    role_ids: List[uuid.UUID] = Field(default_factory=list)
    department_ids: List[uuid.UUID] = Field(default_factory=list)


class InviteCreateRequest(EmployeeAssignments):
    email: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=40)
    channel: DeliveryChannel = "link"
    full_name: str = Field(default="", max_length=200)
    expires_hours: int = Field(default=72, ge=1, le=720)
    basic_access: bool = False


class InviteAcceptRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=8, max_length=255)
    email: str | None = Field(default=None, max_length=255)


class EmployeeCreateRequest(EmployeeAssignments):
    email: str = Field(max_length=255)
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=8, max_length=255)


class CompanySettingsRequest(BaseModel):
    director_user_id: Optional[str] = None


class ProfileUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=200)
    avatar: Optional[str] = None
    birth_date: date | None = None
    position: str | None = Field(default=None, max_length=120)
    work_phone: str | None = Field(default=None, max_length=40)
    about: str | None = Field(default=None, max_length=1000)
    share_birth_date: bool | None = None
    profile_fields: list[ProfileField] | None = Field(default=None, max_length=30)
    profile_data: ProfileDetails | None = None


class DepartmentRequest(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    description: str = Field(default="", max_length=1000)
    unit_type: Literal["department", "team"] = "department"
    parent_id: Optional[str] = None
    head_user_id: Optional[str] = None
    member_ids: Optional[List[str]] = None
    transfer_mode: Literal["move", "add"] = "add"


class RoleRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    permissions: Dict[str, bool] = Field(default_factory=dict)


class UserAssignmentsRequest(BaseModel):
    role_ids: List[str] = Field(default_factory=list)
    department_ids: List[str] = Field(default_factory=list)


class RoleAssignmentsRequest(BaseModel):
    user_ids: List[str] = Field(default_factory=list)
    department_ids: List[str] = Field(default_factory=list)


@app.post("/api/auth/login")
async def login(body: LoginRequest):
    email_norm = body.email.strip().lower()
    user = await database.fetch_one(
        """SELECT user_id, email, full_name, password_hash, is_active,
                  token_version, failed_login_attempts, locked_until
           FROM auth_schema.users
           WHERE LOWER(email) = :email AND deleted_at IS NULL""",
        {"email": email_norm},
    )
    if not user:
        raise HTTPException(status_code=401, detail="Неверный email или пароль")
    if not user["is_active"]:
        raise HTTPException(status_code=403, detail="Учётная запись деактивирована")

    now = datetime.now(timezone.utc)
    if user["locked_until"] and user["locked_until"] > now:
        raise HTTPException(status_code=429, detail="Слишком много попыток входа. Попробуйте позже.")

    ok = await asyncio.to_thread(verify_password, body.password, user["password_hash"], config.password_pepper)
    uid = str(user["user_id"])
    if not ok:
        attempts = int(user["failed_login_attempts"]) + 1
        locked_until = now + timedelta(minutes=LOCK_DURATION_MINUTES) if attempts >= MAX_FAILED_ATTEMPTS else None
        await database.execute(
            """UPDATE auth_schema.users
               SET failed_login_attempts = :attempts, locked_until = :locked
               WHERE user_id = :uid""",
            {"attempts": attempts, "locked": locked_until, "uid": uid},
        )
        raise HTTPException(status_code=401, detail="Неверный email или пароль")

    await database.execute(
        """UPDATE auth_schema.users
           SET failed_login_attempts = 0, locked_until = NULL
           WHERE user_id = :uid""",
        {"uid": uid},
    )

    ctx = await _load_user_context(uid)
    assert ctx is not None
    access_token = create_access_token(
        user_id=ctx["user_id"],
        email=ctx["email"],
        full_name=ctx["full_name"],
        token_version=ctx["token_version"],
        permissions=ctx["permissions"],
        role_ids=ctx["role_ids"],
        department_ids=ctx["department_ids"],
        secret_key=config.jwt_secret_key,
        algorithm=config.jwt_algorithm,
        expires_minutes=config.jwt_expire_minutes,
    )
    return {"access_token": access_token, "token_type": "bearer", "user": ctx}


@app.get("/api/auth/me")
async def auth_me(current_user: CurrentUser = Depends(get_current_user)):
    ctx = await _load_user_context(current_user.user_id)
    if not ctx:
        raise HTTPException(status_code=401, detail="Пользователь не найден")
    return {"user": ctx}


@app.post("/api/auth/logout")
async def auth_logout(current_user: CurrentUser = Depends(get_current_user)):
    await database.execute(
        "UPDATE auth_schema.users SET token_version = token_version + 1 WHERE user_id = :uid",
        {"uid": current_user.user_id},
    )
    return {"status": "logged_out"}


@app.get("/api/auth/invites")
async def list_invites(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "users.invite")
    rows = await database.fetch_all(
        """SELECT invite_id, token, email, delivery_channel, full_name, role_ids, department_ids, expires_at, accepted_at, created_at
           FROM auth_schema.invites
           WHERE :can_manage OR created_by = :creator
           ORDER BY created_at DESC""",
        {"can_manage": current_user.can("org.manage"), "creator": current_user.user_id},
    )
    return {"items": [dict(r) for r in rows]}


def invite_email(value: str | None) -> str:
    email = (value or "").strip().lower()
    if not re.fullmatch(r"[^\s@<>,;]+@[^\s@<>,;]+", email):
        raise HTTPException(status_code=422, detail="Укажите корректный email сотрудника")
    return email


def invite_phone(value: str | None) -> str:
    phone = re.sub(r"[ ()-]", "", (value or "").strip())
    if re.fullmatch(r"[78][0-9]{10}", phone):
        phone = "+7" + phone[1:]
    if not re.fullmatch(r"\+[1-9][0-9]{7,14}", phone):
        raise HTTPException(status_code=422, detail="Укажите номер телефона в международном формате")
    return phone


@app.post("/api/auth/invites", status_code=201)
async def create_invite(body: InviteCreateRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "users.invite")
    if body.basic_access and (body.channel == "link" or body.role_ids or body.department_ids):
        raise HTTPException(status_code=422, detail="Используйте почту или SMS для назначения базового доступа без дополнительных ролей и отделов")
    if body.role_ids or body.department_ids:
        require_permission(current_user, "org.manage")
    email_norm = invite_email(body.email) if body.channel == "email" or (body.channel == "link" and body.email) else None
    if body.basic_access and email_norm == FIRST_ADMIN_EMAIL:
        raise HTTPException(status_code=409, detail="Этот email зарезервирован для администратора")
    role_ids = [BASIC_EMPLOYEE_ROLE_ID] if body.basic_access else [str(value) for value in body.role_ids]
    recipient = invite_phone(body.phone) if body.channel == "sms" else email_norm
    if email_norm:
        existing = await database.fetch_one(
            "SELECT user_id FROM auth_schema.users WHERE LOWER(email) = :email",
            {"email": email_norm},
        )
        if existing:
            raise HTTPException(status_code=409, detail="Сотрудник с таким email уже зарегистрирован")

    token = secrets.token_urlsafe(32)
    invite_id = str(uuid.uuid4())
    expires_at = datetime.now(timezone.utc) + timedelta(hours=body.expires_hours)
    await database.execute(
        """INSERT INTO auth_schema.invites
           (invite_id, token, email, delivery_channel, full_name, role_ids, department_ids, created_by, expires_at)
           VALUES (:iid, :tok, :email, :channel, :name, CAST(:rids AS jsonb), CAST(:dids AS jsonb), :creator, :exp)""",
        {
            "iid": invite_id,
            "tok": token,
            "email": email_norm,
            "channel": body.channel,
            "name": body.full_name.strip(),
            "rids": json.dumps(role_ids),
            "dids": json.dumps([str(value) for value in body.department_ids]),
            "creator": current_user.user_id,
            "exp": expires_at,
        },
    )
    invite_path = f"/invite/{token}"
    invite_url = public_invite_url(invite_path)
    delivery_status = await deliver_invite(body.channel, recipient or "", invite_url, body.expires_hours)
    return {
        "invite_id": invite_id,
        "token": token,
        "invite_path": invite_path,
        "invite_url": invite_url,
        "email": email_norm,
        "channel": body.channel,
        "delivery_status": delivery_status,
        "expires_at": expires_at.isoformat(),
    }


async def insert_employee(
    email: str, full_name: str, pwd_hash: str, role_ids: list, department_ids: list,
) -> str:
    user_id = str(uuid.uuid4())
    created = await database.fetch_one(
        """INSERT INTO auth_schema.users (user_id, email, full_name, password_hash)
           VALUES (:uid, :email, :name, :pwd) ON CONFLICT (email) DO NOTHING RETURNING user_id""",
        {"uid": user_id, "email": email, "name": full_name, "pwd": pwd_hash},
    )
    if not created:
        raise HTTPException(status_code=409, detail="Сотрудник с таким email уже зарегистрирован")
    for rid in role_ids:
        await database.execute(
            """INSERT INTO auth_schema.user_roles (user_id, role_id)
               SELECT CAST(:uid AS uuid), role_id FROM auth_schema.roles WHERE role_id = :rid ON CONFLICT DO NOTHING""",
            {"uid": user_id, "rid": rid},
        )
    for did in department_ids:
        await database.execute(
            """INSERT INTO auth_schema.user_departments (user_id, department_id)
               SELECT CAST(:uid AS uuid), department_id FROM auth_schema.departments WHERE department_id = :did ON CONFLICT DO NOTHING""",
            {"uid": user_id, "did": did},
        )
    return user_id


@app.post("/api/users", status_code=201)
async def create_employee(body: EmployeeCreateRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    email = invite_email(body.email)
    full_name = body.full_name.strip()
    if len(full_name) < 2:
        raise HTTPException(status_code=422, detail="Укажите имя сотрудника")
    pwd_hash = await asyncio.to_thread(hash_password, body.password, config.password_pepper)
    async with database.transaction():
        user_id = await insert_employee(email, full_name, pwd_hash, body.role_ids, body.department_ids)
    return await _load_user_context(user_id)


@app.get("/api/auth/invites/{token}")
async def get_invite_info(token: str):
    row = await database.fetch_one(
        "SELECT email, full_name, expires_at, accepted_at FROM auth_schema.invites WHERE token = :tok",
        {"tok": token},
    )
    if not row:
        raise HTTPException(status_code=404, detail="Приглашение не найдено")
    if row["accepted_at"] is not None:
        raise HTTPException(status_code=410, detail="Приглашение уже использовано")
    if row["expires_at"] <= datetime.now(timezone.utc):
        raise HTTPException(status_code=410, detail="Срок действия приглашения истёк")
    return {"email": row["email"], "full_name": row["full_name"], "expires_at": row["expires_at"]}


@app.post("/api/auth/invites/{token}/accept", status_code=201)
async def accept_invite(token: str, body: InviteAcceptRequest):
    invite = await database.fetch_one(
        "SELECT * FROM auth_schema.invites WHERE token = :tok",
        {"tok": token},
    )
    if not invite or invite["accepted_at"] is not None:
        raise HTTPException(status_code=404, detail="Приглашение недействительно или уже использовано")
    if invite["expires_at"] <= datetime.now(timezone.utc):
        raise HTTPException(status_code=410, detail="Срок действия приглашения истёк")

    email = invite["email"] or invite_email(body.email)
    role_ids = invite["role_ids"] if isinstance(invite["role_ids"], list) else json.loads(invite["role_ids"])
    dept_ids = invite["department_ids"] if isinstance(invite["department_ids"], list) else json.loads(invite["department_ids"])
    if BASIC_EMPLOYEE_ROLE_ID in role_ids and email == FIRST_ADMIN_EMAIL:
        raise HTTPException(status_code=409, detail="Этот email зарезервирован для администратора")
    pwd_hash = await asyncio.to_thread(hash_password, body.password, config.password_pepper)
    async with database.transaction():
        claimed = await database.fetch_one(
            """UPDATE auth_schema.invites SET accepted_at = now()
               WHERE invite_id = :iid AND accepted_at IS NULL AND expires_at > now()
               RETURNING invite_id""",
            {"iid": str(invite["invite_id"])},
        )
        if not claimed:
            raise HTTPException(status_code=410, detail="Приглашение уже использовано или истекло")
        user_id = await insert_employee(email, body.full_name.strip(), pwd_hash, role_ids, dept_ids)

    ctx = await _load_user_context(user_id)
    assert ctx is not None
    access_token = create_access_token(
        user_id=ctx["user_id"],
        email=ctx["email"],
        full_name=ctx["full_name"],
        token_version=ctx["token_version"],
        permissions=ctx["permissions"],
        role_ids=ctx["role_ids"],
        department_ids=ctx["department_ids"],
        secret_key=config.jwt_secret_key,
        algorithm=config.jwt_algorithm,
        expires_minutes=config.jwt_expire_minutes,
    )
    return {"access_token": access_token, "token_type": "bearer", "user": ctx}


@app.get("/api/users")
async def list_users(current_user: CurrentUser = Depends(get_current_user)):
    rows = await database.fetch_all(
        """SELECT user_id, email, full_name, avatar, is_active, created_at
           FROM auth_schema.users WHERE deleted_at IS NULL ORDER BY full_name"""
    )
    items = []
    for row in rows:
        ctx = await _load_user_context(str(row["user_id"]))
        if ctx:
            items.append(ctx)
        else:
            items.append(
                {
                    "user_id": str(row["user_id"]),
                    "email": row["email"],
                    "full_name": row["full_name"],
                    "avatar": row["avatar"],
                    "is_active": row["is_active"],
                    "roles": [],
                    "departments": [],
                }
            )
    return {"items": items}


@app.get("/api/users/deleted")
async def list_deleted_users(current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    rows = await database.fetch_all(
        """SELECT user_id, full_name, email, deleted_at, deleted_at + CAST(:retention AS interval) AS expires_at
           FROM auth_schema.users
           WHERE deleted_at > now() - CAST(:retention AS interval)
           ORDER BY deleted_at DESC, user_id""",
        {"retention": DELETED_USER_RETENTION},
    )
    return {"items": [dict(row) for row in rows]}


async def _load_employee_profile(user_id: str, *, own: bool = False) -> Dict[str, Any]:
    user = await _load_user_context(user_id, include_inactive=not own)
    details = await database.fetch_one(
        """SELECT birth_date, position, work_phone, about, share_birth_date, profile_fields, profile_data, created_at
           FROM auth_schema.users WHERE user_id = :uid""",
        {"uid": user_id},
    )
    if not user or not details:
        raise HTTPException(status_code=404, detail="Сотрудник не найден")

    fields = details["profile_fields"]
    if isinstance(fields, str):
        fields = json.loads(fields)
    fields = [field for field in (fields or []) if field not in REQUIRED_WORK_PROFILE_FIELDS]
    if not own:
        fields = [field for field in fields if field in PUBLIC_PROFILE_FIELDS]
    stored = details["profile_data"]
    if isinstance(stored, str):
        stored = json.loads(stored)

    managers = []
    if "managers" in fields:
        heads = await database.fetch_all(
            """SELECT DISTINCT manager.user_id, manager.full_name
               FROM auth_schema.user_departments ud
               JOIN auth_schema.departments dept ON dept.department_id = ud.department_id
               JOIN auth_schema.users manager ON manager.user_id = dept.head_user_id
               WHERE ud.user_id = :uid AND manager.user_id <> :uid AND manager.is_active
               ORDER BY manager.full_name""",
            {"uid": user_id},
        )
        managers = [{"user_id": str(head["user_id"]), "full_name": head["full_name"]} for head in heads]

    personal_fields = ("work_phone", "about", "birth_date")
    profile = {field: details[field] for field in personal_fields if own or field in fields}
    profile.update(position=details["position"], profile_fields=fields, managers=managers)
    if own or "registered_at" in fields:
        profile["registered_at"] = details["created_at"]
    if own:
        return {**user, **profile, "profile_data": stored, "share_birth_date": details["share_birth_date"]}
    if not details["share_birth_date"]:
        profile.pop("birth_date", None)
    card = {field: user[field] for field in (
        "user_id", "full_name", "email", "avatar", "is_active", "roles", "departments",
    )}
    public_details = {field: stored[field] for field in fields if field in stored}
    return {**card, **profile, "profile_data": public_details}


@app.get("/api/users/profile")
async def get_profile(current_user: CurrentUser = Depends(get_current_user)):
    return await _load_employee_profile(current_user.user_id, own=True)


@app.patch("/api/users/profile")
async def update_profile(body: ProfileUpdateRequest, current_user: CurrentUser = Depends(get_current_user)):
    if body.avatar is not None and body.avatar != "":
        if len(body.avatar) > MAX_AVATAR_LEN or not body.avatar.startswith(ALLOWED_AVATAR_PREFIXES):
            raise HTTPException(status_code=400, detail="Допустимы только PNG/JPEG/WebP аватары до 350 КБ")

    updates = []
    params: Dict[str, Any] = {"uid": current_user.user_id}
    if body.full_name is not None:
        if len(body.full_name.strip()) < 2:
            raise HTTPException(status_code=400, detail="Укажите имя сотрудника")
        updates.append("full_name = :name")
        params["name"] = body.full_name.strip()
    if body.avatar is not None:
        updates.append("avatar = :avatar")
        params["avatar"] = body.avatar or None
    if "birth_date" in body.model_fields_set:
        if body.birth_date and body.birth_date > date.today():
            raise HTTPException(status_code=400, detail="Дата рождения не может быть в будущем")
        updates.append("birth_date = :birth_date")
        params["birth_date"] = body.birth_date
    for field in ("position", "work_phone", "about"):
        value = getattr(body, field)
        if value is not None:
            updates.append(f"{field} = :{field}")
            params[field] = value.strip()
    if body.share_birth_date is not None:
        updates.append("share_birth_date = :share_birth_date")
        params["share_birth_date"] = body.share_birth_date
    if body.profile_fields is not None:
        selected = [field for field in dict.fromkeys(body.profile_fields) if field not in REQUIRED_WORK_PROFILE_FIELDS]
        updates.append("profile_fields = CAST(:profile_fields AS jsonb)")
        params["profile_fields"] = json.dumps(selected)
    if body.profile_data is not None:
        changes = body.profile_data.model_dump(exclude_unset=True, mode="json")
        if changes:
            updates.append("profile_data = profile_data || CAST(:profile_data AS jsonb)")
            params["profile_data"] = json.dumps({
                field: value.strip() if isinstance(value, str) else value for field, value in changes.items()
            })

    if updates:
        await database.execute(
            f"UPDATE auth_schema.users SET {', '.join(updates)} WHERE user_id = :uid",
            params,
        )
    return await _load_employee_profile(current_user.user_id, own=True)


@app.get("/api/users/{user_id}")
async def get_employee_card(user_id: uuid.UUID, current_user: CurrentUser = Depends(get_current_user)):
    return await _load_employee_profile(str(user_id))


@app.post("/api/users/{user_id}/deactivate")
async def deactivate_user(user_id: str, current_user: CurrentUser = Depends(get_current_user)):
    return await _disable_employee(str(user_id), current_user)


@app.delete("/api/users/{user_id}")
async def archive_user(user_id: uuid.UUID, current_user: CurrentUser = Depends(get_current_user)):
    return await _disable_employee(str(user_id), current_user, archive=True)


@app.post("/api/users/{user_id}/restore")
async def restore_user(user_id: uuid.UUID, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    params = {"uid": str(user_id)}
    async with database.transaction():
        employee = await database.fetch_one(
            """UPDATE auth_schema.users
               SET is_active = TRUE, deleted_at = NULL,
                   token_version = token_version + 1, failed_login_attempts = 0, locked_until = NULL
               WHERE user_id = :uid AND deleted_at > clock_timestamp() - CAST(:retention AS interval)
               RETURNING user_id, is_active""",
            {**params, "retention": DELETED_USER_RETENTION},
        )
        if not employee:
            raise HTTPException(status_code=404, detail="Сотрудник недоступен для восстановления")
        await database.execute("DELETE FROM auth_schema.user_roles WHERE user_id = :uid", params)
        await database.execute("DELETE FROM auth_schema.user_departments WHERE user_id = :uid", params)
        await database.execute("UPDATE auth_schema.departments SET head_user_id = NULL WHERE head_user_id = :uid", params)
        await database.execute(
            """UPDATE auth_schema.company_settings SET director_user_id = NULL, updated_at = now()
               WHERE director_user_id = :uid""",
            params,
        )
    return {"status": "restored", "user_id": employee["user_id"], "is_active": employee["is_active"]}


async def _disable_employee(user_id: str, current_user: CurrentUser, *, archive: bool = False) -> dict[str, Any]:
    require_permission(current_user, "org.manage")
    if user_id == current_user.user_id:
        action = "удалить" if archive else "деактивировать"
        raise HTTPException(status_code=400, detail=f"Нельзя {action} самого себя")

    async with database.transaction():
        target = await database.fetch_one(
            """SELECT email, full_name, is_active FROM auth_schema.users
               WHERE user_id = :uid AND deleted_at IS NULL FOR UPDATE""",
            {"uid": user_id},
        )
        if not target:
            raise HTTPException(status_code=404, detail="Сотрудник не найден")
        if archive and target["email"].lower() == FIRST_ADMIN_EMAIL:
            raise HTTPException(status_code=400, detail="Нельзя удалить системного администратора")
        was_active = target["is_active"]
        status = "deleted" if archive else "deactivated" if was_active else "already_deactivated"
        if not was_active and not archive:
            return {"status": status, "user_id": user_id, "successor_user_id": None,
                    "delivery_status": "skipped", "transfer_status": "already_deactivated"}

        await database.execute(
            """UPDATE auth_schema.users
               SET is_active = FALSE, token_version = token_version + 1,
                   deleted_at = CASE WHEN :archive THEN clock_timestamp() ELSE NULL END
               WHERE user_id = :uid""",
            {"uid": user_id, "archive": archive},
        )
        if not was_active:
            return {"status": status, "user_id": user_id, "successor_user_id": None,
                    "delivery_status": "skipped", "transfer_status": "already_deactivated"}

        dept_rows = await database.fetch_all(
            "SELECT department_id, parent_id, head_user_id FROM auth_schema.departments"
        )
        departments_by_id = {
            str(r["department_id"]): DepartmentNode(
                department_id=str(r["department_id"]),
                parent_id=str(r["parent_id"]) if r["parent_id"] else None,
                head_user_id=str(r["head_user_id"]) if r["head_user_id"] else None,
            )
            for r in dept_rows
        }
        user_depts = await database.fetch_all(
            "SELECT department_id FROM auth_schema.user_departments WHERE user_id = :uid",
            {"uid": user_id},
        )
        active_rows = await database.fetch_all(
            "SELECT user_id FROM auth_schema.users WHERE is_active = TRUE"
        )
        active_ids = {str(r["user_id"]) for r in active_rows}

        successor_id = resolve_hierarchy_successor(
            deactivated_user_id=user_id,
            user_department_ids=[str(r["department_id"]) for r in user_depts],
            departments_by_id=departments_by_id,
            active_user_ids=active_ids,
        )
        if not successor_id:
            director_id = await database.fetch_val(
                "SELECT director_user_id FROM auth_schema.company_settings WHERE id = 1"
            )
            director_str = str(director_id) if director_id else None
            if director_str and director_str != user_id and director_str in active_ids:
                successor_id = director_str

        event = build_event_envelope(
            event_type="user_deactivated",
            entity_type="user",
            entity_id=user_id,
            actor_id=current_user.user_id,
            payload={
                "deactivated_user_id": user_id,
                "deactivated_user_name": target["full_name"],
                "successor_user_id": successor_id,
            },
        )
        await database.execute(
            """INSERT INTO auth_schema.outbox_events (event_id, topic, partition_key, payload, status)
               VALUES (:eid, 'crm.users.events', :pkey, CAST(:payload AS jsonb), 'pending')""",
            {"eid": event["event_id"], "pkey": user_id, "payload": json.dumps(event)},
        )

    delivered = await kafka.publish("crm.users.events", event, key=user_id)
    if delivered:
        await database.execute(
            "UPDATE auth_schema.outbox_events SET status = 'sent', sent_at = now() WHERE event_id = :eid",
            {"eid": event["event_id"]},
        )
    else:
        await database.execute(
            "UPDATE auth_schema.outbox_events SET attempts = attempts + 1, last_error = 'Immediate Kafka publish failed' WHERE event_id = :eid",
            {"eid": event["event_id"]},
        )

    return {
        "status": status,
        "user_id": user_id,
        "successor_user_id": successor_id,
        "event_id": event["event_id"],
        "delivery_status": "delivered" if delivered else "queued",
        "transfer_status": "transferred" if successor_id else "no_successor",
    }


@app.get("/api/org/scope")
async def get_org_scope(current_user: CurrentUser = Depends(get_current_user)):
    ctx = await _load_user_context(current_user.user_id)
    if not ctx:
        raise HTTPException(status_code=401, detail="Сессия недействительна")
    dept_rows = await database.fetch_all(
        "SELECT department_id, parent_id, head_user_id FROM auth_schema.departments"
    )
    nodes = [
        DepartmentNode(
            department_id=str(r["department_id"]),
            parent_id=str(r["parent_id"]) if r["parent_id"] else None,
            head_user_id=str(r["head_user_id"]) if r["head_user_id"] else None,
        )
        for r in dept_rows
    ]
    own_depts, sub_depts = compute_department_scopes(ctx["department_ids"], nodes, user_id=current_user.user_id)

    active_rows = await database.fetch_all("SELECT user_id FROM auth_schema.users WHERE is_active = TRUE")
    active_ids = {str(r["user_id"]) for r in active_rows}
    ud_rows = await database.fetch_all("SELECT user_id, department_id FROM auth_schema.user_departments")

    own_user_ids = {current_user.user_id}
    sub_user_ids = set()
    for node in nodes:
        if node.head_user_id and node.head_user_id in active_ids:
            if node.department_id in own_depts:
                own_user_ids.add(node.head_user_id)
            elif node.department_id in sub_depts:
                sub_user_ids.add(node.head_user_id)
    for r in ud_rows:
        uid = str(r["user_id"])
        did = str(r["department_id"])
        if uid not in active_ids:
            continue
        if did in own_depts:
            own_user_ids.add(uid)
        elif did in sub_depts:
            sub_user_ids.add(uid)

    return {
        "user": ctx,
        "own_department_ids": sorted(own_depts),
        "subdepartment_ids": sorted(sub_depts),
        "own_department_user_ids": sorted(own_user_ids),
        "subdepartment_user_ids": sorted(sub_user_ids),
    }


@app.get("/api/org/company")
async def get_company_settings(current_user: CurrentUser = Depends(get_current_user)):
    row = await database.fetch_one("SELECT director_user_id FROM auth_schema.company_settings WHERE id = 1")
    return {"director_user_id": str(row["director_user_id"]) if row and row["director_user_id"] else None}


@app.patch("/api/org/company")
async def update_company_settings(body: CompanySettingsRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    if body.director_user_id:
        exists = await database.fetch_one(
            "SELECT user_id FROM auth_schema.users WHERE user_id = :uid AND is_active = TRUE",
            {"uid": body.director_user_id},
        )
        if not exists:
            raise HTTPException(status_code=404, detail="Выбранный директор не найден или деактивирован")
    await database.execute(
        """INSERT INTO auth_schema.company_settings (id, director_user_id)
           VALUES (1, :uid)
           ON CONFLICT (id) DO UPDATE SET director_user_id = EXCLUDED.director_user_id, updated_at = now()""",
        {"uid": body.director_user_id},
    )
    return {"director_user_id": body.director_user_id}


@app.get("/api/org/departments")
async def list_departments(current_user: CurrentUser = Depends(get_current_user)):
    rows = await database.fetch_all(
        "SELECT department_id, name, description, unit_type, parent_id, head_user_id, created_at FROM auth_schema.departments ORDER BY name"
    )
    return {"items": [dict(r) for r in rows]}


@app.post("/api/org/departments", status_code=201)
async def create_department(body: DepartmentRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    dept_id = str(uuid.uuid4())
    name = body.name.strip()
    description = body.description.strip()
    assigned_ids = list(dict.fromkeys(
        uid for uid in [*(body.member_ids or []), body.head_user_id] if uid
    ))
    async with database.transaction():
        await database.execute(
            """INSERT INTO auth_schema.departments (department_id, name, description, unit_type, parent_id, head_user_id)
               VALUES (:did, :name, :desc, :utype, :pid, :hid)""",
            {
                "did": dept_id,
                "name": name,
                "desc": description,
                "utype": body.unit_type,
                "pid": body.parent_id,
                "hid": body.head_user_id,
            },
        )
        for uid in assigned_ids:
            if body.transfer_mode == "move":
                await database.execute(
                    "DELETE FROM auth_schema.user_departments WHERE user_id = :uid",
                    {"uid": uid},
                )
            await database.execute(
                """INSERT INTO auth_schema.user_departments (user_id, department_id)
                   VALUES (:uid, :did) ON CONFLICT DO NOTHING""",
                {"uid": uid, "did": dept_id},
            )
    return {
        "department_id": dept_id,
        "name": name,
        "description": description,
        "unit_type": body.unit_type,
        "parent_id": body.parent_id,
        "head_user_id": body.head_user_id,
    }


@app.patch("/api/org/departments/{department_id}")
async def update_department(department_id: str, body: DepartmentRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    if body.parent_id == department_id:
        raise HTTPException(status_code=400, detail="Отдел не может ссылаться сам на себя")
    name = body.name.strip()
    description = body.description.strip()
    await database.execute(
        """UPDATE auth_schema.departments
           SET name = :name, description = :desc, unit_type = :utype, parent_id = :pid, head_user_id = :hid
           WHERE department_id = :did""",
        {
            "did": department_id,
            "name": name,
            "desc": description,
            "utype": body.unit_type,
            "pid": body.parent_id,
            "hid": body.head_user_id,
        },
    )
    return {
        "department_id": department_id,
        "name": name,
        "description": description,
        "unit_type": body.unit_type,
        "parent_id": body.parent_id,
        "head_user_id": body.head_user_id,
    }


@app.delete("/api/org/departments/{department_id}")
async def delete_department(department_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    await database.execute("DELETE FROM auth_schema.departments WHERE department_id = :did", {"did": department_id})
    return {"status": "deleted"}


@app.get("/api/org/roles")
async def list_roles(current_user: CurrentUser = Depends(get_current_user)):
    rows = await database.fetch_all(
        "SELECT role_id, name, description, is_system, permissions, created_at FROM auth_schema.roles ORDER BY is_system DESC, created_at ASC, role_id ASC"
    )
    ur_rows = await database.fetch_all(
        """SELECT ur.role_id, ur.user_id FROM auth_schema.user_roles ur
           JOIN auth_schema.users u ON u.user_id = ur.user_id WHERE u.deleted_at IS NULL"""
    )
    dr_rows = await database.fetch_all("SELECT role_id, department_id FROM auth_schema.department_roles")
    users_by_role: Dict[str, List[str]] = {}
    depts_by_role: Dict[str, List[str]] = {}
    for row in ur_rows:
        users_by_role.setdefault(str(row["role_id"]), []).append(str(row["user_id"]))
    for row in dr_rows:
        depts_by_role.setdefault(str(row["role_id"]), []).append(str(row["department_id"]))

    items = []
    for r in rows:
        item = dict(r)
        rid = str(item["role_id"])
        item["role_id"] = rid
        perms = item["permissions"]
        if isinstance(perms, str):
            perms = json.loads(perms)
        item["permissions"] = expand_permissions(perms)
        item["user_ids"] = users_by_role.get(rid, [])
        item["department_ids"] = depts_by_role.get(rid, [])
        items.append(item)
    return {"items": items}


@app.post("/api/org/roles", status_code=201)
async def create_role(body: RoleRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    role_id = str(uuid.uuid4())
    perms = expand_permissions(body.permissions)
    await database.execute(
        """INSERT INTO auth_schema.roles (role_id, name, description, is_system, permissions)
           VALUES (:rid, :name, :desc, FALSE, CAST(:perms AS jsonb))""",
        {"rid": role_id, "name": body.name.strip(), "desc": body.description.strip(), "perms": json.dumps(perms)},
    )
    return {
        "role_id": role_id,
        "name": body.name.strip(),
        "description": body.description.strip(),
        "is_system": False,
        "permissions": perms,
        "user_ids": [],
        "department_ids": [],
    }


@app.patch("/api/org/roles/{role_id}")
async def update_role(role_id: str, body: RoleRequest, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    existing = await database.fetch_one("SELECT is_system FROM auth_schema.roles WHERE role_id = :rid", {"rid": role_id})
    if not existing:
        raise HTTPException(status_code=404, detail="Роль не найдена")
    if existing["is_system"]:
        raise HTTPException(status_code=400, detail="Системную роль нельзя изменять")
    perms = expand_permissions(body.permissions)
    await database.execute(
        """UPDATE auth_schema.roles
           SET name = :name, description = :desc, permissions = CAST(:perms AS jsonb)
           WHERE role_id = :rid""",
        {"rid": role_id, "name": body.name.strip(), "desc": body.description.strip(), "perms": json.dumps(perms)},
    )
    return {"role_id": role_id, "name": body.name.strip(), "description": body.description.strip(), "permissions": perms}


@app.put("/api/org/roles/{role_id}/assignments")
async def update_role_assignments(
    role_id: str,
    body: RoleAssignmentsRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "org.manage")
    existing = await database.fetch_one("SELECT role_id FROM auth_schema.roles WHERE role_id = :rid", {"rid": role_id})
    if not existing:
        raise HTTPException(status_code=404, detail="Роль не найдена")
    user_ids = list(dict.fromkeys(uid for uid in body.user_ids if uid))
    dept_ids = list(dict.fromkeys(did for did in body.department_ids if did))
    async with database.transaction():
        await database.execute(
            """DELETE FROM auth_schema.user_roles ur USING auth_schema.users u
               WHERE ur.role_id = :rid AND u.user_id = ur.user_id AND u.deleted_at IS NULL""",
            {"rid": role_id},
        )
        await database.execute("DELETE FROM auth_schema.department_roles WHERE role_id = :rid", {"rid": role_id})
        for uid in user_ids:
            await database.execute(
                """INSERT INTO auth_schema.user_roles (user_id, role_id)
                   SELECT user_id, :rid FROM auth_schema.users
                   WHERE user_id = :uid AND deleted_at IS NULL ON CONFLICT DO NOTHING""",
                {"uid": uid, "rid": role_id},
            )
        for did in dept_ids:
            await database.execute(
                "INSERT INTO auth_schema.department_roles (department_id, role_id) VALUES (:did, :rid) ON CONFLICT DO NOTHING",
                {"did": did, "rid": role_id},
            )
    return {"role_id": role_id, "user_ids": user_ids, "department_ids": dept_ids}


@app.delete("/api/org/roles/{role_id}")
async def delete_role(role_id: str, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    role = await database.fetch_one("SELECT is_system FROM auth_schema.roles WHERE role_id = :rid", {"rid": role_id})
    if not role:
        raise HTTPException(status_code=404, detail="Роль не найдена")
    if role["is_system"]:
        raise HTTPException(status_code=400, detail="Системную роль нельзя удалить")
    await database.execute("DELETE FROM auth_schema.roles WHERE role_id = :rid", {"rid": role_id})
    return {"status": "deleted"}


@app.get("/api/org/users/{user_id}/assignments")
async def get_user_assignments(user_id: uuid.UUID, current_user: CurrentUser = Depends(get_current_user)):
    require_permission(current_user, "org.manage")
    row = await database.fetch_one(
        """SELECT
               ARRAY(SELECT role_id FROM auth_schema.user_roles WHERE user_id = u.user_id ORDER BY role_id) AS role_ids,
               ARRAY(SELECT department_id FROM auth_schema.user_departments WHERE user_id = u.user_id
                     ORDER BY department_id) AS department_ids
           FROM auth_schema.users u
           WHERE u.user_id = :uid AND u.is_active""",
        {"uid": str(user_id)},
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Активный сотрудник не найден")
    return {
        "role_ids": [str(role_id) for role_id in row["role_ids"]],
        "department_ids": [str(department_id) for department_id in row["department_ids"]],
    }


@app.put("/api/org/users/{user_id}/assignments")
async def update_user_assignments(
    user_id: str,
    body: UserAssignmentsRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    require_permission(current_user, "org.manage")
    async with database.transaction():
        active = await database.fetch_val(
            "SELECT user_id FROM auth_schema.users WHERE user_id = :uid AND is_active FOR UPDATE",
            {"uid": user_id},
        )
        if active is None:
            raise HTTPException(status_code=404, detail="Активный сотрудник не найден")
        await database.execute("DELETE FROM auth_schema.user_roles WHERE user_id = :uid", {"uid": user_id})
        await database.execute("DELETE FROM auth_schema.user_departments WHERE user_id = :uid", {"uid": user_id})
        for rid in body.role_ids:
            await database.execute(
                "INSERT INTO auth_schema.user_roles (user_id, role_id) VALUES (:uid, :rid) ON CONFLICT DO NOTHING",
                {"uid": user_id, "rid": rid},
            )
        for did in body.department_ids:
            await database.execute(
                "INSERT INTO auth_schema.user_departments (user_id, department_id) VALUES (:uid, :did) ON CONFLICT DO NOTHING",
                {"uid": user_id, "did": did},
            )
        return await _load_user_context(user_id)
