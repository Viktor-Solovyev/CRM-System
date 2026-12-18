import asyncio
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from microservices.shared.domain_logic import expand_permissions
from microservices.shared.security import CurrentUser


def test_boards_permission_implications():
    from_create = expand_permissions({"boards.create": True})
    assert from_create["boards.create"] is True
    assert from_create["boards.view"] is True
    assert from_create.get("boards.work") is not True

    from_work = expand_permissions({"boards.work": True})
    assert from_work["boards.work"] is True
    assert from_work["boards.create"] is True
    assert from_work["boards.view"] is True


def test_board_preview_svg_renders_columns_cards_and_privacy():
    from microservices.tasks_service.preview import (
        build_preview_bundle,
        extract_preview_svg,
        render_board_preview_svg,
        svg_to_data_uri,
    )

    board = {
        "board_id": str(uuid.uuid4()),
        "name": "Спринт <Маркетинг>",
        "visibility": "private",
        "accent_color": "#16a34a",
    }
    cols = [
        {"column_id": "c1", "name": "К выполнению", "status_code": "open"},
        {"column_id": "c2", "name": "В работе", "status_code": "in_progress"},
    ]
    past = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    tasks = [
        {"task_id": f"t{i}", "column_id": "c1", "status": "open", "priority": "Срочно", "title": f"Задача №{i}", "deadline_at": past if i == 0 else None, "assignee_ids": ["u1", "u2"]}
        for i in range(6)
    ]

    svg_dark = render_board_preview_svg(board, cols, tasks, theme="dark")
    assert "<svg" in svg_dark
    assert "Спринт &lt;Маркетинг&gt;" in svg_dark
    assert "#16a34a" in svg_dark
    assert "К выполнению" in svg_dark
    assert "Задача №0" in svg_dark
    assert "+1 ещё" in svg_dark  # 2 columns => max_cards=5, so 6-5 = +1 ещё
    assert "#ef4444" in svg_dark  # overdue highlight

    bundle = build_preview_bundle(board, cols, tasks)
    svg_light = extract_preview_svg(bundle, "light")
    assert "#eeede8" in svg_light
    assert svg_to_data_uri(svg_light).startswith("data:image/svg+xml;utf8,")


def test_private_board_access_and_join_isolation(monkeypatch):
    from microservices.tasks_service import main as tasks_main

    creator_id = str(uuid.uuid4())
    outsider_id = str(uuid.uuid4())
    board = {
        "board_id": str(uuid.uuid4()),
        "name": "Закрытый проект",
        "visibility": "private",
        "scope_type": "team",
        "creator_id": creator_id,
    }
    monkeypatch.setattr(tasks_main, "_get_board_member_role", AsyncMock(return_value=None))

    outsider_manager = CurrentUser(outsider_id, "m@test.local", "Менеджер", permissions={"boards.work": True})
    assert asyncio.run(tasks_main._can_access_board(board, outsider_manager)) is False

    superuser = CurrentUser(outsider_id, "admin@test.local", "Директор", permissions={"*": True})
    assert asyncio.run(tasks_main._can_access_board(board, superuser)) is True

    monkeypatch.setattr(tasks_main, "_get_board_or_404", AsyncMock(return_value=board))
    with pytest.raises(HTTPException) as forbidden:
        asyncio.run(tasks_main.join_public_board(board["board_id"], CurrentUser(outsider_id, "u@test.local", "Сотрудник", permissions={"boards.view": True})))
    assert forbidden.value.status_code == 403


def test_create_board_and_employees_require_permissions():
    from microservices.tasks_service import main as tasks_main

    basic = CurrentUser(str(uuid.uuid4()), "b@test.local", "Рядовой", permissions={"tasks.work_own": True, "boards.view": True})
    with pytest.raises(HTTPException) as err_board:
        asyncio.run(tasks_main.create_board(tasks_main.BoardCreate(name="Личная"), basic))
    assert err_board.value.status_code == 403

    with pytest.raises(HTTPException) as err_emp:
        asyncio.run(tasks_main.list_supervised_employees(authorization="Bearer x", current_user=basic))
    assert err_emp.value.status_code == 403


def test_board_columns_permission_allows_editors_and_blocks_members(monkeypatch):
    from microservices.tasks_service import main as tasks_main

    board = {
        "board_id": str(uuid.uuid4()),
        "name": "Колонки",
        "visibility": "public",
        "creator_id": str(uuid.uuid4()),
    }
    editor = CurrentUser(str(uuid.uuid4()), "e@test.local", "Редактор", permissions={"boards.view": True})
    member = CurrentUser(str(uuid.uuid4()), "m@test.local", "Участник", permissions={"boards.view": True})

    monkeypatch.setattr(tasks_main, "_get_board_or_404", AsyncMock(return_value=board))
    monkeypatch.setattr(tasks_main, "_get_board_member_role", AsyncMock(return_value="member"))
    with pytest.raises(HTTPException) as err_col:
        asyncio.run(tasks_main.create_board_column(board["board_id"], tasks_main.BoardColumnCreate(name="Ревью"), member))
    assert err_col.value.status_code == 403

    monkeypatch.setattr(tasks_main, "_get_board_member_role", AsyncMock(return_value="editor"))
    assert asyncio.run(tasks_main._can_edit_board_columns(board, editor)) is True
