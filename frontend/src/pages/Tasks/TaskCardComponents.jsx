import { useState } from "react";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import KanbanBoard from "../../components/KanbanBoard/KanbanBoard";
import { formatDay } from "../../utils/format";
import {
  canClaimTask,
  isTaskOverdue,
  overdueDurationText,
  PERSONAL_KANBAN_COLUMNS,
  sortTasksWithOverdueFirst,
  TASK_STATUS_LABELS,
  taskAssigneeIds,
} from "./taskStatus";

export function AssigneeStack({ task, usersById, size = 24 }) {
  const ids = taskAssigneeIds(task);
  if (!ids.length) {
    return <span className="muted">{task.assignee_role_id ? "Назначена на роль" : "Без исполнителя"}</span>;
  }
  const shown = ids.slice(0, 4);
  const rest = ids.length - shown.length;
  return (
    <span className="assignee-stack" title={ids.map((id) => usersById[id]?.full_name || "Сотрудник").join(", ")}>
      {shown.map((id, idx) => {
        const person = usersById[id];
        const label = `${person?.full_name || "Сотрудник"}${idx === 0 ? " (ответственный)" : " (соисполнитель)"}`;
        return (
          <span key={id} className="assignee-stack-item" title={label}>
            <Avatar name={person?.full_name || "?"} src={person?.avatar} size={size} />
          </span>
        );
      })}
      {rest > 0 && <span className="assignee-stack-more">+{rest}</span>}
    </span>
  );
}

export function TaskBoardLinkChip({ task, onOpenBoard }) {
  if (!task.board_id) return null;
  const label = task.board_name
    ? (task.column_name ? `${task.board_name} · ${task.column_name}` : task.board_name)
    : "Открыть доску";
  return (
    <button
      type="button"
      className="task-board-chip"
      onClick={(event) => {
        event.stopPropagation();
        onOpenBoard?.(task.board_id, task.task_id);
      }}
      title={`Перейти на доску: ${label}`}
    >
      <span className="task-board-dot" style={{ background: task.board_accent_color || "var(--accent)" }} />
      <span>{label}</span>
    </button>
  );
}

export function CollapsibleTaskCategory({ title, count, tone = "neutral", defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`task-cat-panel tone-${tone} ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="task-cat-head"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="task-cat-title">
          <Icon name="chevronRight" size={16} className="task-cat-chevron" />
          <span>{title}</span>
        </span>
        <span className={`badge ${tone === "danger" && count > 0 ? "badge-danger" : tone === "warning" && count > 0 ? "badge-info" : ""}`}>
          {count}
        </span>
      </button>
      <div className="task-cat-collapse" aria-hidden={!open}>
        <div className="task-cat-collapse-inner">
          <div className="task-cat-body">{children}</div>
        </div>
      </div>
    </section>
  );
}

export function TaskCategoryCard({
  task,
  usersById,
  currentUser,
  onSelectTask,
  onOpenBoard,
  onClaim,
  claimPending = false,
}) {
  const overdue = isTaskOverdue(task);
  const creator = usersById[task.creator_id];
  const overdueText = overdue ? overdueDurationText(task.deadline_at) : "";

  return (
    <article className={`task-row-card ${overdue ? "is-overdue" : ""} ${task.status === "done" ? "is-done" : ""}`}>
      <div className="task-row-top">
        <div className="task-row-main">
          <button type="button" className="task-title-btn" onClick={() => onSelectTask(task)}>
            {task.title}
          </button>
          <div className="task-badges-row">
            <span className={`badge ${task.status === "done" ? "badge-success" : "badge-info"}`}>
              {TASK_STATUS_LABELS[task.status] || task.status}
            </span>
            <span className="badge">{task.priority || "Средний"}</span>
            {overdue && <span className="badge badge-danger">{overdueText || "Просрочена"}</span>}
            {task.deadline_at && (
              <span className={`badge ${overdue ? "badge-danger" : ""}`}>
                <Icon name="clock" size={12} /> {formatDay(task.deadline_at)}
              </span>
            )}
            <TaskBoardLinkChip task={task} onOpenBoard={onOpenBoard} />
            {Array.isArray(task.tags) && task.tags.map((tag) => (
              <span key={tag} className="task-tag-pill">{tag}</span>
            ))}
          </div>
        </div>
        {canClaimTask(currentUser, task) && onClaim && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={claimPending}
            onClick={() => onClaim(task.task_id)}
          >
            Взять в работу
          </button>
        )}
      </div>
      <div className="task-row-bottom">
        <div className="task-people-meta">
          <span className="task-person-inline" title={`Постановщик: ${creator?.full_name || "Сотрудник"}`}>
            <span>Постановщик:</span>
            {creator ? <Avatar name={creator.full_name} src={creator.avatar} size={20} /> : null}
            <strong>{creator?.full_name || "Сотрудник"}</strong>
          </span>
        </div>
        <div className="task-person-inline">
          <span>Исполнители:</span>
          <AssigneeStack task={task} usersById={usersById} />
        </div>
      </div>
    </article>
  );
}

export function PersonalKanbanBoard({
  tasks,
  usersById,
  onSelectTask,
  onMoveStatus,
  canMoveTask,
  onCreateInColumn,
  onOpenBoard,
}) {
  const byColumn = Object.fromEntries(PERSONAL_KANBAN_COLUMNS.map((c) => [c.id, []]));
  for (const task of tasks) {
    const colId = Object.hasOwn(byColumn, task.status) ? task.status : "open";
    byColumn[colId].push(task);
  }
  for (const key of Object.keys(byColumn)) {
    byColumn[key] = sortTasksWithOverdueFirst(byColumn[key]);
  }

  return (
    <KanbanBoard
      columns={PERSONAL_KANBAN_COLUMNS}
      itemsByColumn={byColumn}
      getItemId={(task) => task.task_id}
      onMove={onMoveStatus}
      canMoveItem={canMoveTask}
      onCreateInColumn={onCreateInColumn}
      createLabel="+ Задача"
      renderCard={(task) => {
        const overdue = isTaskOverdue(task);
        const creator = usersById[task.creator_id];
        return (
          <button
            type="button"
            className={`kanban-card ${overdue ? "is-overdue" : ""}`}
            onClick={() => onSelectTask(task)}
          >
            <span className="kanban-card-title">{task.title}</span>
            <span className="kanban-card-meta">
              <span className="badge">{task.priority || "Средний"}</span>
              {overdue && <span className="badge badge-danger">{overdueDurationText(task.deadline_at)}</span>}
              {task.deadline_at && !overdue && <span className="badge">{formatDay(task.deadline_at)}</span>}
            </span>
            {task.board_id && (
              <span className="kanban-card-meta">
                <span className="badge">
                  <span className="task-board-dot" style={{ background: task.board_accent_color || "var(--accent)" }} />
                  {" "}{task.board_name || "Доска"}
                </span>
              </span>
            )}
            <span className="kanban-card-people">
              <span>От: {creator?.full_name?.split(" ")[0] || "—"}</span>
              <AssigneeStack task={task} usersById={usersById} size={20} />
            </span>
          </button>
        );
      }}
    />
  );
}
