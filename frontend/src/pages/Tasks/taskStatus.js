export const TASK_STATUS_LABELS = {
  open: "К выполнению",
  in_progress: "В работе",
  done: "Готово",
};

export function columnStatus(column) {
  if (!column) return null;
  return Object.keys(TASK_STATUS_LABELS).find((status) => TASK_STATUS_LABELS[status] === column.name) || null;
}

export function columnForTask(task, columns) {
  const stored = columns.find((column) => column.column_id === task.column_id);
  if (stored && (!columnStatus(stored) || columnStatus(stored) === task.status)) return stored;
  return columns.find((column) => columnStatus(column) === task.status) || stored || columns[0];
}
