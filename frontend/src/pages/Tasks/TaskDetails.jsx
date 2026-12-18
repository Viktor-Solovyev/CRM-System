import { useState } from "react";
import { api, can } from "../../api/client";
import EntityChat from "../../components/EntityChat/EntityChat";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import { EmployeeLink } from "../Profile/EmployeeCard";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { deadlineFromDate, formatDay, isOverdue, localDateInput } from "../../utils/format";
import { toast } from "../../utils/toast";
import { canClaimTask, canWorkTask, overdueDurationText, TASK_STATUS_LABELS, taskAssigneeIds } from "./taskStatus";

export default function TaskDetails({
  task: initialTask,
  users = [],
  currentUser,
  onClose,
  onChanged,
  onOpenBoard,
  initialTab = "details",
}) {
  const [task, setTask] = useState(initialTask);
  const [tab, setTab] = useState(initialTab);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const initialIds = taskAssigneeIds(initialTask);
  const [draft, setDraft] = useState({
    title: initialTask.title || "",
    description: initialTask.description || "",
    priority: initialTask.priority || "Средний",
    status: initialTask.status || "open",
    deadline_at: localDateInput(initialTask.deadline_at),
    assignee_user_id: initialIds[0] || "",
    co_assignee_ids: initialIds.slice(1),
    tags: Array.isArray(initialTask.tags) ? initialTask.tags : [],
  });
  const [tagDraft, setTagDraft] = useState("");
  const { pending, error, submit } = useSubmit();
  const orgScope = useApiResource("/api/org/scope").data;
  const allUsersRequest = useApiResource(users.length ? null : "/api/users");
  const resolvedUsers = users.length ? users : (allUsersRequest.data?.items || []);
  const assigneeIds = taskAssigneeIds(task);
  const creator = resolvedUsers.find((u) => u.user_id === task.creator_id);
  const canWork = canWorkTask(currentUser, task, orgScope);
  const canChange = canWork || assigneeIds.includes(currentUser.user_id);
  const canTake = canClaimTask(currentUser, task);
  const dealUrl = task.deal_id && (can(currentUser, "pipelines.view") || can(currentUser, "deals.work_own") || can(currentUser, "deals.view_department"))
    ? `/api/deals/${encodeURIComponent(task.deal_id)}`
    : null;
  const dealRequest = useApiResource(dealUrl);
  const roleRequest = useApiResource(task.assignee_role_id ? "/api/org/roles" : null);
  const role = roleRequest.data?.items?.find((item) => item.role_id === task.assignee_role_id);

  const canAssignAny = can(currentUser, "tasks.assign_other_departments");
  const canSubdepts = can(currentUser, "tasks.view_subdepartments") || can(currentUser, "tasks.work_subdepartments");
  const allowedIds = orgScope
    ? new Set([
      currentUser.user_id,
      ...(orgScope.own_department_user_ids || []),
      ...(canSubdepts ? (orgScope.subdepartment_user_ids || []) : []),
    ])
    : null;
  const editableUsers = resolvedUsers.filter((u) => u.is_active !== false && (canAssignAny || !allowedIds || allowedIds.has(u.user_id)));

  const saveEdit = (event) => {
    event.preventDefault();
    submit(async () => {
      const title = draft.title.trim();
      if (!title) throw new Error("Введите название задачи.");
      const nextIds = [];
      if (draft.assignee_user_id) {
        nextIds.push(draft.assignee_user_id);
        for (const id of draft.co_assignee_ids) {
          if (id && !nextIds.includes(id)) nextIds.push(id);
        }
      }
      const updated = await api(`/api/tasks/${task.task_id}`, {
        method: "PATCH",
        body: {
          title,
          description: draft.description,
          priority: draft.priority,
          status: draft.status,
          deadline_at: deadlineFromDate(draft.deadline_at),
          tags: draft.tags,
          ...(nextIds.length ? { assignee_user_id: nextIds[0], assignee_ids: nextIds } : {}),
        },
      });
      setTask(updated);
      setEditing(false);
      onChanged?.(updated);
      toast("Задача обновлена");
    });
  };

  const updateStatus = (status) => submit(async () => {
    try {
      const updated = await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body: { status } });
      setTask(updated);
      onChanged?.(updated);
      toast("Статус задачи обновлён");
    } catch (failure) {
      onChanged?.();
      throw failure;
    }
  });

  const claim = () => submit(async () => {
    const path = `/api/tasks/${task.task_id}`;
    try {
      const updated = await api(`${path}/claim`, { method: "POST" });
      setTask(updated);
      onChanged?.(updated);
      toast("Задача закреплена за вами");
    } catch (failure) {
      if (failure.status === 409) {
        const fresh = await api(path).catch(() => null);
        if (fresh) setTask(fresh);
        onChanged?.(fresh);
      }
      throw failure;
    }
  });

  const overdue = isOverdue(task.deadline_at, task.status === "done");

  return (
    <Modal title={task.title} onClose={() => { if (!pending) onClose(); }}>
      <div className="form-stack">
        <div className="tabs-row">
          <button className={`tab-pill ${tab === "details" ? "active" : ""}`} aria-pressed={tab === "details"} onClick={() => setTab("details")}>Карточка</button>
          <button className={`tab-pill ${tab === "chat" ? "active" : ""}`} aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>Чат задачи</button>
        </div>
        {tab === "details" ? (editing ? (
          <form className="form-stack" onSubmit={saveEdit}>
            <label className="field">Название задачи
              <input className="input" required maxLength={255} value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
            </label>
            <label className="field">Описание
              <textarea className="textarea" maxLength={3000} value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
            </label>
            <div className="field-pair">
              <label className="field">Статус
                <select className="select" value={draft.status}
                  onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
                  {Object.entries(TASK_STATUS_LABELS).map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
                </select>
              </label>
              <label className="field">Приоритет
                <select className="select" value={draft.priority}
                  onChange={(event) => setDraft({ ...draft, priority: event.target.value })}>
                  <option>Низкий</option><option>Средний</option><option>Срочно</option>
                </select>
              </label>
            </div>
            <div className="field-pair">
              <label className="field">Ответственный
                <select className="select" value={draft.assignee_user_id}
                  onChange={(event) => setDraft({
                    ...draft,
                    assignee_user_id: event.target.value,
                    co_assignee_ids: draft.co_assignee_ids.filter((id) => id !== event.target.value),
                  })}>
                  <option value="">Не изменять</option>
                  {editableUsers.map((u) => <option key={u.user_id} value={u.user_id}>{u.full_name}</option>)}
                </select>
              </label>
              <label className="field">Дедлайн
                <input type="date" className="input" value={draft.deadline_at}
                  onChange={(event) => setDraft({ ...draft, deadline_at: event.target.value })} />
              </label>
            </div>
            {editableUsers.length > 1 && draft.assignee_user_id && (
              <div className="field">
                <span>Соисполнители</span>
                <div className="coassignees-grid">
                  {editableUsers.filter((u) => u.user_id !== draft.assignee_user_id).map((u) => {
                    const checked = draft.co_assignee_ids.includes(u.user_id);
                    return (
                      <button
                        key={u.user_id}
                        type="button"
                        className={`coassignee-chip ${checked ? "checked" : ""}`}
                        onClick={() => setDraft((curr) => ({
                          ...curr,
                          co_assignee_ids: checked
                            ? curr.co_assignee_ids.filter((id) => id !== u.user_id)
                            : [...curr.co_assignee_ids, u.user_id],
                        }))}
                      >
                        {checked ? "✓ " : "+ "}{u.full_name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {error && <p className="notice notice-error" role="alert">{error}</p>}
            <div className="field">
              <span>Теги</span>
              <div className="board-column-row">
                <input
                  type="text"
                  className="input"
                  placeholder="Добавить тег…"
                  maxLength={40}
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const t = tagDraft.trim();
                      if (t && !draft.tags.includes(t)) setDraft((c) => ({ ...c, tags: [...c.tags, t] }));
                      setTagDraft("");
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const t = tagDraft.trim();
                    if (t && !draft.tags.includes(t)) setDraft((c) => ({ ...c, tags: [...c.tags, t] }));
                    setTagDraft("");
                  }}
                >
                  + Тег
                </button>
              </div>
              {draft.tags.length > 0 && (
                <div className="task-tags-row">
                  {draft.tags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="task-tag-pill"
                      onClick={() => setDraft((c) => ({ ...c, tags: c.tags.filter((x) => x !== t) }))}
                    >
                      {t} ×
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="form-actions">
              <button type="button" className="btn" disabled={pending} onClick={() => setEditing(false)}>Отмена</button>
              <button className="btn btn-primary" disabled={pending}>Сохранить</button>
            </div>
          </form>
        ) : <>
          {task.description && <p className="preserve-lines">{task.description}</p>}
          <dl className="record-details">
            <dt>Статус</dt>
            <dd>
              <span className={`badge ${task.status === "done" ? "badge-success" : "badge-info"}`}>
                {TASK_STATUS_LABELS[task.status] || task.status}
              </span>
            </dd>
            <dt>Приоритет</dt><dd>{task.priority || "—"}</dd>
            <dt>Постановщик</dt>
            <dd>{creator ? <EmployeeLink user={creator} variant="name" /> : "Сотрудник"}</dd>
            <dt>Исполнители</dt>
            <dd>
              {assigneeIds.length ? (
                <div className="task-badges-row">
                  {assigneeIds.map((uid) => (
                    <EmployeeLink
                      key={uid}
                      user={resolvedUsers.find((user) => user.user_id === uid) || { user_id: uid }}
                      variant="name"
                    />
                  ))}
                </div>
              ) : "Не назначен"}
            </dd>
            {task.assignee_role_id && <div className="detail-field"><dt>Роль</dt><dd>{role?.name || "Назначена на роль"}</dd></div>}
            {task.board_id && <div className="detail-field">
              <dt>Канбан-доска</dt>
              <dd>
                {onOpenBoard ? (
                  <button
                    type="button"
                    className="task-board-chip"
                    onClick={() => {
                      onClose();
                      onOpenBoard(task.board_id, task.task_id);
                    }}
                  >
                    <span className="task-board-dot" style={{ background: task.board_accent_color || "var(--accent)" }} />
                    <span>{task.board_name || "Открыть доску"}</span>
                  </button>
                ) : (task.board_name || "Привязана к доске")}
              </dd>
            </div>}
            {task.deal_id && <div className="detail-field">
              <dt>Сделка</dt>
              <dd>{dealRequest.data
                ? <a className="link-btn" href={`/deals/${encodeURIComponent(task.deal_id)}`}>{dealRequest.data.title}</a>
                : dealRequest.loading ? "Загрузка…" : "Сделка недоступна"}</dd>
            </div>}
            <dt>Дедлайн</dt>
            <dd className={overdue ? "text-danger" : ""}>
              {formatDay(task.deadline_at) || "—"}
              {overdue && ` · ${overdueDurationText(task.deadline_at)}`}
            </dd>
            {Array.isArray(task.tags) && task.tags.length > 0 && (
              <div className="detail-field">
                <dt>Теги</dt>
                <dd>
                  <div className="task-tags-row">
                    {task.tags.map((tag) => <span key={tag} className="task-tag-pill">{tag}</span>)}
                  </div>
                </dd>
              </div>
            )}
          </dl>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          {(canChange || canTake || canWork) && (
            <div className="form-actions">
              {canTake && <button className="btn btn-primary" disabled={pending} onClick={claim}>Взять в работу</button>}
              {canChange && (
                <>
                  {task.status !== "in_progress" && task.status !== "done" && (
                    <button className="btn" disabled={pending} onClick={() => updateStatus("in_progress")}>В работу</button>
                  )}
                  {task.status !== "review" && task.status !== "done" && (
                    <button className="btn" disabled={pending} onClick={() => updateStatus("review")}>На проверку</button>
                  )}
                  {task.status === "done"
                    ? <button className="btn" disabled={pending} onClick={() => updateStatus("in_progress")}>Вернуть в работу</button>
                    : <button className="btn btn-primary" disabled={pending} onClick={() => updateStatus("done")}>Завершить</button>}
                </>
              )}
              {canWork && (
                <>
                  <button type="button" className="btn" disabled={pending} onClick={() => setEditing(true)}>Редактировать</button>
                  <button type="button" className="btn btn-danger" disabled={pending} onClick={() => setConfirmDelete(true)}>Удалить</button>
                </>
              )}
            </div>
          )}
        </>) : <EntityChat key={task.task_id} entityType="task" entityId={task.task_id} currentUserId={currentUser.user_id} />}
      </div>
      {confirmDelete && (
        <ConfirmAction
          title="Удаление задачи"
          buttonLabel="Удалить задачу"
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api(`/api/tasks/${task.task_id}`, { method: "DELETE" });
            onChanged?.();
            onClose();
            toast("Задача удалена");
          }}
        >
          <p>Удалить задачу «{task.title}»?</p>
        </ConfirmAction>
      )}
    </Modal>
  );
}
