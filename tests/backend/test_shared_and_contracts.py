import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest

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
