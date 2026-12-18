import html
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List
from urllib.parse import quote

HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

THEMES = {
    "dark": {
        "bg": "#1b1f22",
        "header_bg": "#23292b",
        "border": "#454d51",
        "col_bg": "#262c2f",
        "card_bg": "#2b3033",
        "card_overdue_bg": "#382226",
        "text": "#e4e7e5",
        "muted": "#a9b4b4",
        "pill_bg": "#32393d",
    },
    "light": {
        "bg": "#eeede8",
        "header_bg": "#f3f1ec",
        "border": "#cdd1c9",
        "col_bg": "#e4e7e1",
        "card_bg": "#fcfaf6",
        "card_overdue_bg": "#fdebec",
        "text": "#2c3532",
        "muted": "#5c6964",
        "pill_bg": "#e0e5df",
    },
}

PRIORITY_COLORS = {
    "Срочно": "#ef4444",
    "Средний": "#3b82f6",
    "Низкий": "#64748b",
}


def normalize_accent_color(color: Any) -> str:
    val = str(color or "").strip()
    return val if HEX_COLOR_RE.match(val) else "#2563eb"


def _clip(text: str, max_len: int) -> str:
    cleaned = " ".join(str(text or "").split())
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip() + "…"


def _is_overdue(task: Dict[str, Any], now: datetime) -> bool:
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
        return dl < now
    return False


def render_board_preview_svg(
    board: Dict[str, Any],
    columns: List[Dict[str, Any]],
    tasks: List[Dict[str, Any]],
    theme: str = "dark",
) -> str:
    """Генерирует лёгкий SVG-снимок канбан-доски для карточки в каталоге досок."""
    palette = THEMES["light"] if theme == "light" else THEMES["dark"]
    accent = normalize_accent_color(board.get("accent_color"))
    now = datetime.now(timezone.utc)

    visible_cols = columns[:4] if columns else [{"column_id": "empty", "name": "К выполнению", "status_code": "open"}]
    col_count = len(visible_cols)
    width = 360
    height = 204
    pad_x = 12
    gap = 8
    col_w = (width - pad_x * 2 - gap * max(col_count - 1, 0)) / max(col_count, 1)
    col_y = 44
    col_h = height - col_y - 10

    by_col: Dict[str, List[Dict[str, Any]]] = {str(c["column_id"]): [] for c in visible_cols}
    fallback_col_id = str(visible_cols[0]["column_id"])
    for task in tasks:
        cid = str(task.get("column_id") or "")
        if cid in by_col:
            by_col[cid].append(task)
        else:
            status_code = task.get("status")
            matched = next((str(c["column_id"]) for c in visible_cols if c.get("status_code") == status_code), None)
            if matched:
                by_col[matched].append(task)
            elif fallback_col_id in by_col:
                by_col[fallback_col_id].append(task)

    board_title = html.escape(_clip(board.get("name") or "Доска", 26))
    is_private = board.get("visibility") == "private"
    total_tasks = len(tasks)
    lock_svg = (
        f'<g transform="translate(14, 15)" fill="none" stroke="{accent}" stroke-width="1.5">'
        '<rect x="1.5" y="5" width="9" height="7" rx="1.5"/>'
        '<path d="M3.5 5V3.5a2.5 2.5 0 0 1 5 0V5"/>'
        "</g>"
        if is_private
        else f'<circle cx="19" cy="21" r="4" fill="{accent}"/>'
    )

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">',
        f'<rect x="0.5" y="0.5" width="{width - 1}" height="{height - 1}" rx="12" fill="{palette["bg"]}" stroke="{palette["border"]}"/>',
        f'<path d="M12 1 H{width - 12} Q{width - 1} 1 {width - 1} 12 V36 H1 V12 Q1 1 12 1 Z" fill="{palette["header_bg"]}"/>',
        f'<rect x="1" y="1" width="{width - 2}" height="4" rx="2" fill="{accent}"/>',
        lock_svg,
        f'<text x="31" y="25" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="12" font-weight="600" fill="{palette["text"]}">{board_title}</text>',
        f'<rect x="{width - 56}" y="12" width="44" height="18" rx="9" fill="{palette["pill_bg"]}"/>',
        f'<text x="{width - 34}" y="24" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="10" font-weight="600" fill="{palette["muted"]}">{total_tasks} зад.</text>',
    ]

    max_cards = 4 if col_count >= 3 else 5
    title_chars = 11 if col_count >= 4 else (15 if col_count == 3 else 24)
    col_title_chars = 10 if col_count >= 4 else (14 if col_count == 3 else 22)

    for idx, col in enumerate(visible_cols):
        cx = round(pad_x + idx * (col_w + gap), 1)
        cid = str(col["column_id"])
        col_tasks = by_col.get(cid, [])
        col_tasks_sorted = sorted(
            col_tasks,
            key=lambda t: (0 if _is_overdue(t, now) else 1, int(t.get("sort_order", 1000))),
        )
        cname = html.escape(_clip(col.get("name") or "Колонка", col_title_chars))

        parts.append(
            f'<rect x="{cx}" y="{col_y}" width="{col_w:.1f}" height="{col_h}" rx="8" fill="{palette["col_bg"]}" stroke="{palette["border"]}" stroke-width="0.7"/>'
        )
        parts.append(
            f'<text x="{cx + 7:.1f}" y="{col_y + 15}" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="9.5" font-weight="600" fill="{palette["muted"]}">{cname}</text>'
        )
        parts.append(
            f'<text x="{cx + col_w - 7:.1f}" y="{col_y + 15}" text-anchor="end" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="9" font-weight="600" fill="{palette["muted"]}">{len(col_tasks)}</text>'
        )

        card_y = col_y + 23
        card_h = 26
        card_gap = 5
        shown = col_tasks_sorted[:max_cards]
        for t in shown:
            overdue = _is_overdue(t, now)
            done = t.get("status") == "done"
            stripe = "#ef4444" if overdue else ("#22c55e" if done else PRIORITY_COLORS.get(t.get("priority"), accent))
            cbg = palette["card_overdue_bg"] if overdue else palette["card_bg"]
            cstroke = "#ef4444" if overdue else palette["border"]
            t_title = html.escape(_clip(t.get("title") or "Задача", title_chars))
            parts.append(
                f'<rect x="{cx + 5:.1f}" y="{card_y}" width="{col_w - 10:.1f}" height="{card_h}" rx="5" fill="{cbg}" stroke="{cstroke}" stroke-width="0.7"/>'
            )
            parts.append(
                f'<rect x="{cx + 5:.1f}" y="{card_y + 3}" width="2.5" height="{card_h - 6}" rx="1.2" fill="{stripe}"/>'
            )
            parts.append(
                f'<text x="{cx + 11:.1f}" y="{card_y + 12}" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="8.5" font-weight="500" fill="{palette["text"]}">{t_title}</text>'
            )
            # Мини-индикаторы исполнителей
            assignees = t.get("assignee_ids") or ([t["assignee_user_id"]] if t.get("assignee_user_id") else [])
            dot_count = min(len(assignees), 3)
            for d_i in range(dot_count):
                dx = cx + col_w - 10 - d_i * 6
                parts.append(
                    f'<circle cx="{dx:.1f}" cy="{card_y + 19.5}" r="2.6" fill="{accent if d_i == 0 else palette["muted"]}" opacity="{1.0 if d_i == 0 else 0.7}"/>'
                )
            if overdue:
                parts.append(
                    f'<rect x="{cx + 11:.1f}" y="{card_y + 17}" width="20" height="4" rx="2" fill="#ef4444" opacity="0.85"/>'
                )
            elif done:
                parts.append(
                    f'<rect x="{cx + 11:.1f}" y="{card_y + 17}" width="16" height="4" rx="2" fill="#22c55e" opacity="0.75"/>'
                )
            card_y += card_h + card_gap

        hidden_count = len(col_tasks_sorted) - len(shown)
        if hidden_count > 0:
            parts.append(
                f'<text x="{cx + col_w / 2:.1f}" y="{col_y + col_h - 5}" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="8.5" fill="{palette["muted"]}">+{hidden_count} ещё</text>'
            )
        elif not shown:
            parts.append(
                f'<text x="{cx + col_w / 2:.1f}" y="{col_y + 42}" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="8.5" fill="{palette["muted"]}" opacity="0.6">Пусто</text>'
            )

    parts.append("</svg>")
    return "".join(parts)


def build_preview_bundle(
    board: Dict[str, Any],
    columns: List[Dict[str, Any]],
    tasks: List[Dict[str, Any]],
) -> str:
    return json.dumps(
        {
            "dark": render_board_preview_svg(board, columns, tasks, "dark"),
            "light": render_board_preview_svg(board, columns, tasks, "light"),
        },
        ensure_ascii=False,
    )


def extract_preview_svg(stored_bundle: str, theme: str = "dark") -> str:
    if not stored_bundle:
        return ""
    if stored_bundle.lstrip().startswith("<svg"):
        return stored_bundle
    try:
        parsed = json.loads(stored_bundle)
        if isinstance(parsed, dict):
            key = "light" if theme == "light" else "dark"
            return parsed.get(key) or parsed.get("dark") or ""
    except json.JSONDecodeError:
        pass
    return ""


def svg_to_data_uri(svg_text: str) -> str:
    if not svg_text:
        return ""
    return f"data:image/svg+xml;utf8,{quote(svg_text)}"
