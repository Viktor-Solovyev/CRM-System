import { can } from "../../api/client.js";

export const TASK_STATUS_LABELS = {
  open: "К выполнению",
  in_progress: "В работе",
  review: "На проверке",
  done: "Готово",
};

export const PERSONAL_KANBAN_COLUMNS = [
  { id: "open", name: "К выполнению", color: "#64748b", status_code: "open" },
  { id: "in_progress", name: "В работе", color: "#3b82f6", status_code: "in_progress" },
  { id: "review", name: "На проверке", color: "#f59e0b", status_code: "review" },
  { id: "done", name: "Готово", color: "#22c55e", status_code: "done" },
];

export const BOARD_ACCENT_COLORS = [
  "#2563eb",
  "#3fbe94",
  "#8b5cf6",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#0ea5e9",
  "#64748b",
];

export function columnStatus(column) {
  if (!column) return null;
  if (Object.hasOwn(column, "status_code")) {
    return Object.hasOwn(TASK_STATUS_LABELS, column.status_code) ? column.status_code : null;
  }
  return Object.keys(TASK_STATUS_LABELS).find((status) => TASK_STATUS_LABELS[status] === column.name) || null;
}

export function canCreateBoard(user) {
  return Boolean(can(user, "boards.create") || can(user, "boards.work"));
}

export function canManageTaskBoard(user, board) {
  if (!user || !board) return false;
  if (can(user, "*")) return true;
  if (typeof board.can_manage === "boolean") return board.can_manage;
  if ((board.visibility || "public") === "public" && can(user, "boards.work")) return true;
  if (board.my_board_role === "owner") return true;
  return board.creator_id === user.user_id && (can(user, "boards.create") || can(user, "boards.work"));
}

export function canInviteTaskBoard(user, board) {
  if (!user || !board) return false;
  if (canManageTaskBoard(user, board)) return true;
  if (typeof board.can_invite === "boolean") return board.can_invite;
  return board.my_board_role === "owner" || board.my_board_role === "editor";
}

export function canEditBoardColumns(user, board) {
  return canInviteTaskBoard(user, board);
}

export function canSeeEmployeesTasks(user) {
  return Boolean(
    can(user, "*")
    || can(user, "tasks.view_department")
    || can(user, "tasks.view_subdepartments")
    || can(user, "tasks.view_all"),
  );
}

export function canClaimTask(user, task) {
  return Boolean(
    task?.assignee_role_id && !task.taken_by_user_id && task.status !== "done"
    && (can(user, "*") || user?.role_ids?.includes(task.assignee_role_id)),
  );
}

export function taskAssigneeIds(task) {
  if (!task) return [];
  const ids = Array.isArray(task.assignee_ids) ? [...task.assignee_ids] : [];
  for (const id of [task.taken_by_user_id, task.assignee_user_id]) {
    if (id && !ids.includes(id)) ids.unshift(id);
  }
  return ids;
}

export function canWorkTask(user, task, scope = null) {
  if (!task || !user) return false;
  if (can(user, "tasks.work_all")) return true;
  const involved = [task.creator_id, task.assignee_user_id, task.taken_by_user_id, ...taskAssigneeIds(task)].filter(Boolean);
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

export function isTaskOverdue(task, now = new Date()) {
  if (!task || task.status === "done" || !task.deadline_at) return false;
  const dl = new Date(task.deadline_at);
  return !Number.isNaN(dl.getTime()) && dl.getTime() < now.getTime();
}

export function overdueDurationText(deadlineAt, now = new Date()) {
  if (!deadlineAt) return "";
  const diffMs = now.getTime() - new Date(deadlineAt).getTime();
  if (Number.isNaN(diffMs) || diffMs <= 0) return "";
  const hours = Math.floor(diffMs / 3600000);
  if (hours < 24) return hours <= 1 ? "Просрочена" : `Просрочена · ${hours} ч.`;
  const days = Math.floor(hours / 24);
  return `Просрочена · ${days} дн.`;
}

export function sortTasksWithOverdueFirst(tasks) {
  const now = new Date();
  return [...tasks].sort((a, b) => {
    const ao = isTaskOverdue(a, now) ? 0 : 1;
    const bo = isTaskOverdue(b, now) ? 0 : 1;
    if (ao !== bo) return ao - bo;
    const ad = a.deadline_at ? new Date(a.deadline_at).getTime() : Number.MAX_SAFE_INTEGER;
    const bd = b.deadline_at ? new Date(b.deadline_at).getTime() : Number.MAX_SAFE_INTEGER;
    if (ad !== bd) return ad - bd;
    return String(a.title || "").localeCompare(String(b.title || ""), "ru");
  });
}

/**
 * Разбивает задачи сотрудника на логические сворачиваемые категории для вкладки «Мои задачи».
 */
export function buildMyTaskCategories(myTasks = [], roleTasks = [], createdTasks = [], currentUserId = "") {
  const now = new Date();
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  const endOfWeek = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
  const recentDoneLimit = new Date(now.getTime() - 14 * 24 * 3600 * 1000);

  const overdue = [];
  const today = [];
  const thisWeek = [];
  const backlog = [];
  const doneRecent = [];

  for (const task of myTasks) {
    if (task.status === "done") {
      const updated = task.updated_at ? new Date(task.updated_at) : null;
      if (!updated || updated >= recentDoneLimit) doneRecent.push(task);
      continue;
    }
    if (isTaskOverdue(task, now)) {
      overdue.push(task);
      continue;
    }
    if (!task.deadline_at) {
      backlog.push(task);
      continue;
    }
    const dl = new Date(task.deadline_at);
    if (dl <= endOfToday) today.push(task);
    else if (dl <= endOfWeek) thisWeek.push(task);
    else backlog.push(task);
  }

  const delegated = createdTasks.filter((task) => {
    if (task.status === "done") return false;
    const ids = taskAssigneeIds(task);
    return ids.length > 0 && !ids.includes(currentUserId);
  });

  const categories = [
    {
      id: "overdue",
      title: "Просроченные",
      tone: "danger",
      defaultOpen: overdue.length > 0,
      items: sortTasksWithOverdueFirst(overdue),
      emptyText: "Просроченных задач нет",
    },
    {
      id: "today",
      title: "На сегодня",
      tone: "warning",
      defaultOpen: true,
      items: sortTasksWithOverdueFirst(today),
      emptyText: "На сегодня задач нет",
    },
    {
      id: "week",
      title: "На этой неделе",
      tone: "info",
      defaultOpen: true,
      items: sortTasksWithOverdueFirst(thisWeek),
      emptyText: "На ближайшую неделю задач нет",
    },
    {
      id: "backlog",
      title: "Позже и без срока",
      tone: "neutral",
      defaultOpen: overdue.length + today.length + thisWeek.length === 0 || backlog.length <= 12,
      items: sortTasksWithOverdueFirst(backlog),
      emptyText: "Отложенных задач нет",
    },
  ];

  if (roleTasks.length > 0) {
    categories.push({
      id: "role",
      title: "Задачи на роль (можно взять в работу)",
      tone: "accent",
      defaultOpen: true,
      items: sortTasksWithOverdueFirst(roleTasks),
      emptyText: "Свободных задач на ваши роли нет",
    });
  }

  if (delegated.length > 0) {
    categories.push({
      id: "delegated",
      title: "Порученные мной",
      tone: "neutral",
      defaultOpen: false,
      items: sortTasksWithOverdueFirst(delegated),
      emptyText: "Вы не поручали активных задач коллегам",
    });
  }

  categories.push({
    id: "done",
    title: "Завершённые недавно",
    tone: "success",
    defaultOpen: false,
    items: doneRecent,
    emptyText: "Нет завершённых задач за последние 14 дней",
  });

  return categories;
}
