from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Set


SORT_STEP = 1000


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
