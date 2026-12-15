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
import { canClaimTask, canWorkTask, TASK_STATUS_LABELS } from "./taskStatus";

export default function TaskDetails({ task: initialTask, users = [], currentUser, onClose, onChanged, initialTab = "details" }) {
  const [task, setTask] = useState(initialTask);
  const [tab, setTab] = useState(initialTab);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState({
    title: initialTask.title || "",
    description: initialTask.description || "",
    priority: initialTask.priority || "Средний",
    deadline_at: localDateInput(initialTask.deadline_at),
  });
  const { pending, error, submit } = useSubmit();
  const orgScope = useApiResource("/api/org/scope").data;
  const assignee = task.taken_by_user_id || task.assignee_user_id;
  const canWork = canWorkTask(currentUser, task, orgScope);
  const canChange = canWork || assignee === currentUser.user_id;
  const canTake = canClaimTask(currentUser, task);
  const dealUrl = task.deal_id && (can(currentUser, "pipelines.view") || can(currentUser, "deals.work_own") || can(currentUser, "deals.view_department"))
    ? `/api/deals/${encodeURIComponent(task.deal_id)}`
    : null;
  const dealRequest = useApiResource(dealUrl);
  const roleRequest = useApiResource(task.assignee_role_id ? "/api/org/roles" : null);
  const role = roleRequest.data?.items?.find((item) => item.role_id === task.assignee_role_id);

  const saveEdit = (event) => {
    event.preventDefault();
    submit(async () => {
      const title = draft.title.trim();
      if (!title) throw new Error("Введите название задачи.");
      const updated = await api(`/api/tasks/${task.task_id}`, {
        method: "PATCH",
        body: {
          title,
          description: draft.description,
          priority: draft.priority,
          deadline_at: deadlineFromDate(draft.deadline_at),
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
              <label className="field">Приоритет
                <select className="select" value={draft.priority}
                  onChange={(event) => setDraft({ ...draft, priority: event.target.value })}>
                  <option>Низкий</option><option>Средний</option><option>Срочно</option>
                </select>
              </label>
              <label className="field">Дедлайн
                <input type="date" className="input" value={draft.deadline_at}
                  onChange={(event) => setDraft({ ...draft, deadline_at: event.target.value })} />
              </label>
            </div>
            {error && <p className="notice notice-error" role="alert">{error}</p>}
            <div className="form-actions">
              <button type="button" className="btn" disabled={pending} onClick={() => setEditing(false)}>Отмена</button>
              <button className="btn btn-primary" disabled={pending}>Сохранить</button>
            </div>
          </form>
        ) : <>
          {task.description && <p className="preserve-lines">{task.description}</p>}
          <dl className="record-details">
            <dt>Статус</dt><dd>{TASK_STATUS_LABELS[task.status] || task.status}</dd>
            <dt>Приоритет</dt><dd>{task.priority || "—"}</dd>
            <dt>Исполнитель</dt><dd>{assignee ? <EmployeeLink user={users.find((user) => user.user_id === assignee) || { user_id: assignee }} variant="name" /> : "Не назначен"}</dd>
            {task.assignee_role_id && <div className="detail-field"><dt>Роль</dt><dd>{role?.name || "Назначена на роль"}</dd></div>}
            {task.deal_id && <div className="detail-field">
              <dt>Сделка</dt>
              <dd>{dealRequest.data
                ? <a className="link-btn" href={`/deals/${encodeURIComponent(task.deal_id)}`}>{dealRequest.data.title}</a>
                : dealRequest.loading ? "Загрузка…" : "Сделка недоступна"}</dd>
            </div>}
            <dt>Дедлайн</dt><dd className={isOverdue(task.deadline_at, task.status === "done") ? "text-danger" : ""}>{formatDay(task.deadline_at) || "—"}</dd>
          </dl>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          {(canChange || canTake || canWork) && (
            <div className="form-actions">
              {canTake && <button className="btn btn-primary" disabled={pending} onClick={claim}>Взять в работу</button>}
              {canChange && (task.status === "done"
                ? <button className="btn" disabled={pending} onClick={() => updateStatus("in_progress")}>Вернуть в работу</button>
                : <button className="btn" disabled={pending} onClick={() => updateStatus("done")}>Завершить</button>)}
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
