from collections import deque
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple


SORT_STEP = 1000

PERMISSION_IMPLICATIONS: Dict[str, Tuple[str, ...]] = {
    "tasks.work_all": (
        "tasks.work_subdepartments",
        "tasks.work_department",
        "tasks.work_own",
        "tasks.view_all",
        "tasks.view_subdepartments",
        "tasks.view_department",
    ),
    "tasks.work_subdepartments": ("tasks.work_own", "tasks.view_subdepartments"),
    "tasks.work_department": ("tasks.work_own", "tasks.view_department"),
    "tasks.view_all": ("tasks.view_subdepartments", "tasks.view_department"),
    "boards.work": ("boards.create", "boards.view"),
    "boards.create": ("boards.view",),
    "pipelines.work": ("pipelines.view",),
    "deals.work_all": (
        "deals.work_subdepartments",
        "deals.work_department",
        "deals.work_own",
        "deals.view_all",
        "deals.view_subdepartments",
        "deals.view_department",
    ),
    "deals.work_subdepartments": ("deals.work_own", "deals.view_subdepartments"),
    "deals.work_department": ("deals.work_own", "deals.view_department"),
    "deals.view_all": ("deals.view_subdepartments", "deals.view_department"),
    "contacts.work": ("contacts.view",),
    "org.manage": ("users.invite",),
}

LEGACY_PERMISSION_MAP: Dict[str, Tuple[str, ...]] = {
    "deals.view": ("deals.view_all", "pipelines.view"),
    "deals.edit": ("deals.work_own",),
    "deals.edit_all": ("deals.work_all",),
    "pipelines.manage": ("pipelines.work",),
    "contacts.edit": ("contacts.work",),
    "tasks.view": ("boards.view",),
    "tasks.create": ("tasks.work_own",),
    "tasks.boards.manage": ("boards.work", "tasks.work_all"),
}


def expand_permissions(perms: Optional[Dict[str, Any]]) -> Dict[str, bool]:
    """Разворачивает права с учётом иерархии ('работа' -> 'просмотр', 'все' -> 'отдел' -> 'свои')
    и обратной совместимости со старыми ключами."""
    if not isinstance(perms, dict):
        return {}
    expanded: Dict[str, bool] = {k: bool(v) for k, v in perms.items()}
    if expanded.get("*"):
        expanded["*"] = True
        return expanded

    queue = deque([k for k, v in expanded.items() if v])
    seen = set(queue)
    while queue:
        key = queue.popleft()
        for target in (*LEGACY_PERMISSION_MAP.get(key, ()), *PERMISSION_IMPLICATIONS.get(key, ())):
            expanded[target] = True
            if target not in seen:
                seen.add(target)
                queue.append(target)
    return expanded


def merge_permissions(role_permissions_list: Iterable[Dict[str, Any]]) -> Dict[str, bool]:
    """Сложение разрешений нескольких ролей пользователя по логическому ИЛИ (OR)."""
    merged: Dict[str, bool] = {}
    for perms in role_permissions_list:
        if not isinstance(perms, dict):
            continue
        for key, value in perms.items():
            if value is True:
                merged[key] = True
            elif key not in merged:
                merged[key] = False
    return merged


def compute_midpoint_sort_order(prev_order: Optional[int], next_order: Optional[int]) -> Optional[int]:
    """Вычисляет новый sort_order для карточки на Kanban без пересчёта всей колонки.
    Возвращает None, если зазор исчерпан и требуется перебалансировка колонки."""
    if prev_order is None and next_order is None:
        return SORT_STEP
    if prev_order is None:
        assert next_order is not None
        candidate = next_order - SORT_STEP
        return candidate if candidate < next_order else None
    if next_order is None:
        return prev_order + SORT_STEP
    if next_order - prev_order <= 1:
        return None
    return (prev_order + next_order) // 2


def rebalance_sort_orders(item_ids: List[str], step: int = SORT_STEP) -> Dict[str, int]:
    """Присваивает разреженные позиции с шагом step (1000, 2000, ...)."""
    return {item_id: (idx + 1) * step for idx, item_id in enumerate(item_ids)}


@dataclass(frozen=True)
class DepartmentNode:
    department_id: str
    parent_id: Optional[str]
    head_user_id: Optional[str]


def resolve_hierarchy_successor(
    deactivated_user_id: str,
    user_department_ids: Iterable[str],
    departments_by_id: Dict[str, DepartmentNode],
    active_user_ids: Set[str],
) -> Optional[str]:
    """Определяет преемника при деактивации сотрудника по дереву отделов:
    1) сначала руководитель текущего отдела (если активен и не сам увольняемый),
    2) иначе подъём по parent_id вплоть до директора/корня дерева.
    Защищено от циклов в дереве отделов."""
    for dept_id in user_department_ids:
        visited: Set[str] = set()
        current_id: Optional[str] = dept_id
        while current_id and current_id not in visited:
            visited.add(current_id)
            dept = departments_by_id.get(current_id)
            if not dept:
                break
            head = dept.head_user_id
            if head and head != deactivated_user_id and head in active_user_ids:
                return head
            current_id = dept.parent_id
    return None


def compute_department_scopes(
    user_department_ids: Iterable[str],
    departments: Iterable[DepartmentNode],
    user_id: Optional[str] = None,
) -> Tuple[Set[str], Set[str]]:
    """Возвращает (own_department_ids, descendant_department_ids) по дереву отделов:
    1) own_department_ids: отделы, где пользователь состоит или является руководителем;
    2) descendant_department_ids: все дочерние и внучатые отделы ниже own_department_ids."""
    dept_map = {d.department_id: d for d in departments}
    own_ids: Set[str] = {did for did in user_department_ids if did in dept_map}
    if user_id:
        for dept in dept_map.values():
            if dept.head_user_id == user_id:
                own_ids.add(dept.department_id)

    children_by_parent: Dict[str, List[str]] = {}
    for dept in dept_map.values():
        if dept.parent_id and dept.parent_id in dept_map:
            children_by_parent.setdefault(dept.parent_id, []).append(dept.department_id)

    descendants: Set[str] = set()
    queue = deque(own_ids)
    visited = set(own_ids)
    while queue:
        current = queue.popleft()
        for child_id in children_by_parent.get(current, ()):
            if child_id in visited:
                continue
            visited.add(child_id)
            descendants.add(child_id)
            queue.append(child_id)
    return own_ids, descendants
