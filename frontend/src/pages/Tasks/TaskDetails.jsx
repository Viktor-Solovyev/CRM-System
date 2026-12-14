import { useState } from "react";
import { api, can } from "../../api/client";
import EntityChat from "../../components/EntityChat/EntityChat";
import Modal from "../../components/Modal/Modal";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { formatDay, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";
import { canClaimTask, TASK_STATUS_LABELS } from "./taskStatus";

export default function TaskDetails({ task: initialTask, users = [], currentUser, onClose, onChanged, initialTab = "details" }) {
  const [task, setTask] = useState(initialTask);
  const [tab, setTab] = useState(initialTab);
  const { pending, error, submit } = useSubmit();
  const assignee = task.taken_by_user_id || task.assignee_user_id;
  const canChange = can(currentUser, "tasks.boards.manage") || (can(currentUser, "tasks.view")
    && [assignee, task.creator_id].includes(currentUser.user_id));
  const canTake = canClaimTask(currentUser, task);
  const dealUrl = task.deal_id && can(currentUser, "deals.view") ? `/api/deals/${encodeURIComponent(task.deal_id)}` : null;
  const dealRequest = useApiResource(dealUrl);
  const roleRequest = useApiResource(task.assignee_role_id ? "/api/org/roles" : null);
  const role = roleRequest.data?.items?.find((item) => item.role_id === task.assignee_role_id);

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
    <Modal title={task.title} width={600} onClose={() => { if (!pending) onClose(); }}>
      <div className="form-stack">
        <div className="tabs-row">
          <button className={`tab-pill ${tab === "details" ? "active" : ""}`} aria-pressed={tab === "details"} onClick={() => setTab("details")}>Карточка</button>
          <button className={`tab-pill ${tab === "chat" ? "active" : ""}`} aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>Чат задачи</button>
        </div>
        {tab === "details" ? <>
          {task.description && <p className="preserve-lines">{task.description}</p>}
          <dl className="record-details">
            <dt>Статус</dt><dd>{TASK_STATUS_LABELS[task.status] || task.status}</dd>
            <dt>Приоритет</dt><dd>{task.priority || "—"}</dd>
            <dt>Исполнитель</dt><dd>{users.find((user) => user.user_id === assignee)?.full_name || (assignee ? "Сотрудник" : "Не назначен")}</dd>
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
          {(canChange || canTake) && (
            <div className="form-actions">
              {canTake && <button className="btn btn-primary" disabled={pending} onClick={claim}>Взять в работу</button>}
              {canChange && (task.status === "done"
                ? <button className="btn" disabled={pending} onClick={() => updateStatus("in_progress")}>Вернуть в работу</button>
                : <button className="btn" disabled={pending} onClick={() => updateStatus("done")}>Завершить</button>)}
            </div>
          )}
        </> : <EntityChat key={task.task_id} entityType="task" entityId={task.task_id} currentUserId={currentUser.user_id} />}
      </div>
    </Modal>
  );
}
