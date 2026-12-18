import asyncio
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from microservices.shared.config import load_config
from microservices.shared.db import split_sql_statements
from microservices.shared.domain_logic import (
    DepartmentNode,
    compute_department_scopes,
    compute_midpoint_sort_order,
    expand_permissions,
    merge_permissions,
    rebalance_sort_orders,
    resolve_hierarchy_successor,
)
from microservices.shared.events import build_event_envelope


def test_profile_always_shows_work_details_and_keeps_document_fields_private(monkeypatch):
    from microservices.auth_service import main as auth

    user = {
        "user_id": "employee",
        "full_name": "Сотрудник",
        "email": "employee@example.test",
        "avatar": None,
        "is_active": True,
        "roles": [{"role_id": "manager", "name": "Менеджер"}],
        "departments": [{"department_id": "sales", "name": "Продажи"}],
    }
    details = {
        "profile_fields": None,
        "profile_data": {"city": "Казань", "nickname": "Регата", "employee_number": "CRM-17"},
        "position": "Менеджер",
        "birth_date": None,
        "work_phone": "",
        "about": "",
        "share_birth_date": False,
        "created_at": None,
    }
    monkeypatch.setattr(auth, "_load_user_context", AsyncMock(return_value=user))
    monkeypatch.setattr(auth.database, "fetch_one", AsyncMock(return_value=details))

    own = asyncio.run(auth._load_employee_profile("employee", own=True))
    public = asyncio.run(auth._load_employee_profile("employee"))
    assert own["profile_fields"] == public["profile_fields"] == []
    assert own["position"] == public["position"] == "Менеджер"
    assert own["roles"] == public["roles"] == user["roles"]
    assert own["departments"] == public["departments"] == user["departments"]
    assert public["profile_data"] == {}

    update = auth.ProfileUpdateRequest(
        profile_fields=["position", "roles", "departments", "city", "nickname", "employee_number"],
        profile_data={"nickname": "Регата"},
    )
    details["profile_fields"] = json.dumps(update.profile_fields)
    own = asyncio.run(auth._load_employee_profile("employee", own=True))
    public = asyncio.run(auth._load_employee_profile("employee"))
    assert own["profile_fields"] == ["city", "nickname", "employee_number"]
    assert own["profile_data"]["employee_number"] == "CRM-17"
    assert public["profile_fields"] == ["city", "nickname"]
    assert public["profile_data"] == {"city": "Казань", "nickname": "Регата"}


def test_employee_assignment_details_require_organization_management(monkeypatch):
    from microservices.auth_service import main as auth

    target, role, department = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    fetch = AsyncMock(return_value={"role_ids": [role], "department_ids": [department]})
    monkeypatch.setattr(auth.database, "fetch_one", fetch)
    viewer = auth.CurrentUser(str(uuid.uuid4()), "viewer@example.test", "Сотрудник")
    with pytest.raises(HTTPException) as forbidden:
        asyncio.run(auth.get_user_assignments(target, viewer))
    assert forbidden.value.status_code == 403
    fetch.assert_not_awaited()

    manager = auth.CurrentUser(str(uuid.uuid4()), "manager@example.test", "Администратор", permissions={"org.manage": True})
    assert asyncio.run(auth.get_user_assignments(target, manager)) == {
        "role_ids": [str(role)], "department_ids": [str(department)],
    }
    query, params = fetch.await_args.args
    assert "auth_schema.user_roles" in query
    assert "auth_schema.user_departments" in query
    assert params == {"uid": str(target)}


@pytest.mark.parametrize(("channel", "field", "address", "destination"), [
    ("email", "email", " New.Employee@example.test ", "new.employee@example.test"),
    ("sms", "phone", "+7 900 111-22-33", "+79001112233"),
])
def test_registration_invitation_assigns_the_basic_role_on_the_server(monkeypatch, channel, field, address, destination):
    from microservices.auth_service import main as auth

    inviter = auth.CurrentUser(
        user_id=str(uuid.uuid4()), email="inviter@example.test",
        full_name="Руководитель", permissions={"users.invite": True},
    )
    monkeypatch.setattr(auth.database, "fetch_one", AsyncMock(return_value=None))
    save_invite = AsyncMock()
    monkeypatch.setattr(auth.database, "execute", save_invite)
    deliver = AsyncMock(return_value="sent")
    monkeypatch.setattr(auth, "deliver_invite", deliver)

    invite = asyncio.run(auth.create_invite(auth.InviteCreateRequest(
        channel=channel, basic_access=True, **{field: address},
    ), inviter))
    stored = save_invite.await_args.args[1]
    assert json.loads(stored["rids"]) == [auth.BASIC_EMPLOYEE_ROLE_ID]
    assert json.loads(stored["dids"]) == []
    assert stored["email"] == (destination if channel == "email" else None)
    assert invite["delivery_status"] == "sent"
    deliver.assert_awaited_once_with(channel, destination, invite["invite_url"], 72)
    assert auth.BASIC_EMPLOYEE_PERMISSIONS["tasks.work_own"]
    assert not {"*", "org.manage", "users.invite"} & auth.BASIC_EMPLOYEE_PERMISSIONS.keys()

    with pytest.raises(HTTPException) as error:
        asyncio.run(auth.create_invite(auth.InviteCreateRequest(
            channel=channel, basic_access=True, role_ids=[uuid.uuid4()], **{field: address},
        ), inviter))
    assert error.value.status_code == 422
    assert save_invite.await_count == 1


def test_sort_order_midpoint_and_rebalance():
    assert compute_midpoint_sort_order(None, None) == 1000
    assert compute_midpoint_sort_order(1000, None) == 2000
    assert compute_midpoint_sort_order(None, 2000) == 1000
    assert compute_midpoint_sort_order(1000, 2000) == 1500
    assert compute_midpoint_sort_order(1000, 1001) is None

    rebalanced = rebalance_sort_orders(["a", "b", "c"])
    assert rebalanced == {"a": 1000, "b": 2000, "c": 3000}


def test_resolve_hierarchy_successor_climbs_tree_and_avoids_cycles():
    departments = {
        "root": DepartmentNode(department_id="root", parent_id=None, head_user_id="director"),
        "sales": DepartmentNode(department_id="sales", parent_id="root", head_user_id="head_sales"),
        "group_a": DepartmentNode(department_id="group_a", parent_id="sales", head_user_id="deactivated_lead"),
        "cycle_1": DepartmentNode(department_id="cycle_1", parent_id="cycle_2", head_user_id=None),
        "cycle_2": DepartmentNode(department_id="cycle_2", parent_id="cycle_1", head_user_id=None),
    }
    active = {"director", "head_sales"}

    assert resolve_hierarchy_successor("deactivated_lead", ["group_a"], departments, active) == "head_sales"
    assert resolve_hierarchy_successor("head_sales", ["sales"], departments, active) == "director"
    assert resolve_hierarchy_successor("u1", ["cycle_1"], departments, active) is None


def test_merge_permissions_or_semantics():
    merged = merge_permissions([
        {"deals.view": True, "deals.edit": False},
        {"deals.edit": True, "tasks.view": True},
    ])
    assert merged["deals.view"] is True
    assert merged["deals.edit"] is True
    assert merged["tasks.view"] is True


def test_split_sql_statements_strips_comments():
    sql = """
    -- Комментарий
    CREATE SCHEMA IF NOT EXISTS auth_schema;
    CREATE TABLE auth_schema.t (id INT);
    """
    stmts = split_sql_statements(sql)
    assert len(stmts) == 2
    assert stmts[0].startswith("CREATE SCHEMA")
    assert stmts[1].startswith("CREATE TABLE")


def test_event_envelope_has_required_fields():
    env = build_event_envelope(
        event_type="deal_stage_changed",
        entity_type="deal",
        entity_id="123",
        actor_id="456",
        payload={"to_stage_name": "Переговоры"},
    )
    for key in ("event_id", "event_type", "event_version", "occurred_at", "entity_type", "entity_id", "actor_id", "payload"):
        assert key in env
    assert env["event_version"] == 1


def test_config_rejects_placeholders_in_production(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://u:p@postgres:5432/crm_db")
    monkeypatch.setenv("JWT_SECRET_KEY", "CHANGE_ME_SECRET")
    with pytest.raises(RuntimeError):
        load_config()


def test_all_microservice_schemas_and_gateway_exist():
    services = [
        "auth_service",
        "contacts_service",
        "deals_service",
        "tasks_service",
        "chat_activity_ws_service",
    ]
    for svc in services:
        schema_file = BACKEND_DIR / "microservices" / svc / "schema.sql"
        main_file = BACKEND_DIR / "microservices" / svc / "main.py"
        assert schema_file.exists(), f"Missing {schema_file}"
        assert main_file.exists(), f"Missing {main_file}"
        assert len(split_sql_statements(schema_file.read_text(encoding="utf-8"))) >= 1

    # Проверяем таблицы надёжности BE-05
    auth_sql = (BACKEND_DIR / "microservices" / "auth_service" / "schema.sql").read_text(encoding="utf-8")
    assert "outbox_events" in auth_sql
    assert "processed_events" in (BACKEND_DIR / "microservices" / "deals_service" / "schema.sql").read_text(encoding="utf-8")
    assert "processed_events" in (BACKEND_DIR / "microservices" / "tasks_service" / "schema.sql").read_text(encoding="utf-8")

    compose_text = (ROOT_DIR / "docker-compose.yml").read_text(encoding="utf-8")
    assert "zookeeper" not in compose_text.lower()
    assert "KAFKA_PROCESS_ROLES" in compose_text
    assert "tasks-service" in compose_text

    gateway_text = (ROOT_DIR / "gateway" / "nginx.conf").read_text(encoding="utf-8")
    assert "/api/(pipelines|deals)" in gateway_text
    assert "/api/(tasks|boards)" in gateway_text
    assert "/ws" in gateway_text
    assert "limit_req_status 429" in gateway_text

    # По AGENTS.md в CRM не должно быть /api/all_data и /api/sync
    for py_or_js in list((ROOT_DIR / "backend").rglob("*.py")) + list((ROOT_DIR / "frontend" / "src").rglob("*.js*")):
        content = py_or_js.read_text(encoding="utf-8")
        assert "/api/all_data" not in content
        assert "/api/sync" not in content


def test_tasks_list_query_does_not_bind_uid_globally():
    tasks_main = (BACKEND_DIR / "microservices" / "tasks_service" / "main.py").read_text(encoding="utf-8")
    list_tasks_block = tasks_main.split("async def list_tasks(")[1].split("@app.")[0]
    assert 'params: Dict[str, Any] = {"limit": limit, "offset": offset}' in list_tasks_block
    assert 'Literal["my", "created", "role", "department", "subdepartments", "all"]' in list_tasks_block


def test_chat_ws_normalization_handles_uuid_datetime_and_json_strings():
    chat_main = (BACKEND_DIR / "microservices" / "chat_activity_ws_service" / "main.py").read_text(encoding="utf-8")
    assert "serialize_chat_message" in chat_main
    assert "serialize_notification" in chat_main
    assert "json.loads(json.dumps(message, default=str))" in chat_main
    auth_main = (BACKEND_DIR / "microservices" / "auth_service" / "main.py").read_text(encoding="utf-8")
    assert '"Полный доступ"' in auth_main
    assert '"tasks.work_department": True' in auth_main
    assert '"deals.work_department": True' in auth_main


def test_expand_permissions_and_department_scopes():
    expanded = expand_permissions({"tasks.work_department": True, "pipelines.work": True})
    assert expanded["tasks.work_own"] is True
    assert expanded["tasks.view_department"] is True
    assert expanded["pipelines.view"] is True
    assert expanded.get("tasks.view_all") is not True

    legacy = expand_permissions({"deals.edit": True, "contacts.edit": True})
    assert legacy["deals.work_own"] is True
    assert legacy["contacts.work"] is True
    assert legacy["contacts.view"] is True

    nodes = [
        DepartmentNode(department_id="sales", parent_id=None, head_user_id="head_sales"),
        DepartmentNode(department_id="b2b", parent_id="sales", head_user_id="head_b2b"),
        DepartmentNode(department_id="sub_b2b", parent_id="b2b", head_user_id=None),
        DepartmentNode(department_id="legal", parent_id=None, head_user_id="head_legal"),
    ]
    own, subs = compute_department_scopes(["sales"], nodes, user_id="head_sales")
    assert own == {"sales"}
    assert subs == {"b2b", "sub_b2b"}
