import os
import sys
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
    compute_midpoint_sort_order,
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

    # Если увольняется руководитель подотдела, задача/сделка уходит главе родительского отдела
    assert resolve_hierarchy_successor("deactivated_lead", ["group_a"], departments, active) == "head_sales"
    # Если увольняется глава sales, поднимается к директору
    assert resolve_hierarchy_successor("head_sales", ["sales"], departments, active) == "director"
    # Если преемник неактивен, цикл не зацикливается
    assert resolve_hierarchy_successor("u1", ["cycle_1"], departments, active) is None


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

    compose_text = (ROOT_DIR / "docker-compose.yml").read_text(encoding="utf-8")
    assert "zookeeper" not in compose_text.lower()
    assert "KAFKA_PROCESS_ROLES" in compose_text
    assert "tasks-service" in compose_text

    gateway_text = (ROOT_DIR / "gateway" / "nginx.conf").read_text(encoding="utf-8")
    assert "/api/(pipelines|deals)" in gateway_text
    assert "/api/(tasks|boards)" in gateway_text
    assert "/ws" in gateway_text

    # По AGENTS.md в CRM не должно быть /api/all_data и /api/sync
    for py_or_js in list((ROOT_DIR / "backend").rglob("*.py")) + list((ROOT_DIR / "frontend" / "src").rglob("*.js*")):
        content = py_or_js.read_text(encoding="utf-8")
        assert "/api/all_data" not in content
        assert "/api/sync" not in content
