import { useState } from "react";
import { api, can } from "../../api/client";
import EntityChat from "../../components/EntityChat/EntityChat";
import Modal from "../../components/Modal/Modal";
import { useSubmit } from "../../hooks/useSubmit";
import { formatDay, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";
import { columnStatus, TASK_STATUS_LABELS } from "./taskStatus";

export default function TaskDetails({ task: initialTask, board, users = [], currentUser, onClose, onChanged, initialTab = "details" }) {
  const [task, setTask] = useState(initialTask);
  const [tab, setTab] = useState(initialTab);
  const { pending, error, submit } = useSubmit();
  const assignee = task.taken_by_user_id || task.assignee_user_id;
  const canChange = can(currentUser, "*") || (can(currentUser, "tasks.view")
    && [assignee, task.creator_id].includes(currentUser.user_id));

  const updateStatus = (status) => submit(async () => {
    const body = { status };
    try {
      if (task.board_id) {
        const currentBoard = board?.board_id === task.board_id
          ? board
          : (await api("/api/boards")).items.find((item) => item.board_id === task.board_id);
        const column = currentBoard?.columns.find((item) => columnStatus(item) === status);
        if (!column) throw new Error("Не удалось найти колонку для этого статуса.");
        body.column_id = column.column_id;
      }
      const updated = await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body });
      setTask(updated);
      onChanged?.(updated);
      toast("Статус задачи обновлён");
    } catch (failure) {
      onChanged?.();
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
            <dt>Дедлайн</dt><dd className={isOverdue(task.deadline_at, task.status === "done") ? "text-danger" : ""}>{formatDay(task.deadline_at) || "—"}</dd>
          </dl>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          {canChange && (
            <div className="form-actions">
              {task.status === "done"
                ? <button className="btn" disabled={pending} onClick={() => updateStatus("in_progress")}>Вернуть в работу</button>
                : <button className="btn btn-primary" disabled={pending} onClick={() => updateStatus("done")}>Завершить</button>}
            </div>
          )}
        </> : <EntityChat key={task.task_id} entityType="task" entityId={task.task_id} currentUserId={currentUser.user_id} />}
      </div>
    </Modal>
  );
}
