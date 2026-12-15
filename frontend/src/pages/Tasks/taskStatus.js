import { can } from "../../api/client.js";

export const TASK_STATUS_LABELS = {
  open: "К выполнению",
  in_progress: "В работе",
  done: "Готово",
};

export function columnStatus(column) {
  if (!column) return null;
  if (Object.hasOwn(column, "status_code")) {
    return Object.hasOwn(TASK_STATUS_LABELS, column.status_code) ? column.status_code : null;
  }
  return Object.keys(TASK_STATUS_LABELS).find((status) => TASK_STATUS_LABELS[status] === column.name) || null;
}

export function canManageTaskBoard(user, board) {
  return Boolean(board && can(user, "boards.work"));
}

export function canClaimTask(user, task) {
  return Boolean(
    task.assignee_role_id && !task.taken_by_user_id && task.status !== "done"
    && (can(user, "*") || user.role_ids?.includes(task.assignee_role_id)),
  );
}

export function canWorkTask(user, task, scope = null) {
  if (!task || !user) return false;
  if (can(user, "tasks.work_all")) return true;
  const involved = [task.creator_id, task.assignee_user_id, task.taken_by_user_id].filter(Boolean);
  if (can(user, "tasks.work_own") && involved.includes(user.user_id)) return true;
  if (can(user, "tasks.work_department") && scope?.own_department_user_ids?.some((id) => involved.includes(id))) {
    return true;
  }
  if (can(user, "tasks.work_subdepartments") && scope?.subdepartment_user_ids?.some((id) => involved.includes(id))) {
    return true;
  }
  return false;
}

export function columnForTask(task, columns) {
  const stored = columns.find((column) => column.column_id === task.column_id);
  if (stored && (!columnStatus(stored) || columnStatus(stored) === task.status)) return stored;
  return columns.find((column) => columnStatus(column) === task.status) || stored || columns[0];
}
