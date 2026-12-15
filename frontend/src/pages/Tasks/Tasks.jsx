import { useState } from "react";
import { api, can } from "../../api/client";
import KanbanBoard from "../../components/KanbanBoard/KanbanBoard";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDay, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";
import BoardEditor from "./BoardEditor";
import TaskDetails from "./TaskDetails";
import TaskForm from "./TaskForm";
import TaskFromNotification from "./TaskFromNotification";
import { canClaimTask, canManageTaskBoard, columnForTask, columnStatus, TASK_STATUS_LABELS } from "./taskStatus";

export default function Tasks({
  mode, onNavigate, currentUser, boardId, onBoardChange, notificationTaskId, notificationTaskTab, onCloseNotification,
}) {
  const [scope, setScope] = useState("my");
  const [boardEditor, setBoardEditor] = useState(null);
  const [activeTask, setActiveTask] = useState(null);

  const boardsRequest = useApiResource(mode === "boards" && can(currentUser, "boards.view") ? "/api/boards" : null);
  const boards = boardsRequest.data?.items || [];
  const selectedBoard = boards.find((board) => board.board_id === boardId);
  const tasksRequest = usePagedCollection(mode === "my" ? `/api/tasks?scope=${scope}`
    : mode === "boards" && selectedBoard ? `/api/tasks?board_id=${encodeURIComponent(boardId)}` : null);
  const usersRequest = useApiResource(activeTask ? "/api/users" : null);
  const tasks = tasksRequest.items;
  const canCreate = can(currentUser, "tasks.work_own");
  const canCreateBoard = can(currentUser, "boards.work");
  const change = useSubmit();
  const scopes = [
    ["my", "Мои"],
    ["role", "Задачи роли"],
    ["created", "Порученные"],
    ...(can(currentUser, "tasks.view_department") ? [["department", "Отдел"]] : []),
    ...(can(currentUser, "tasks.view_subdepartments") ? [["subdepartments", "Дочерние отделы"]] : []),
    ...(can(currentUser, "tasks.view_all") ? [["all", "Все задачи"]] : []),
  ];

  useWebSocket(Boolean(selectedBoard && tasks.length), tasks.map((task) => `task:${task.task_id}`).sort(), (event) => {
    if (event.type === "task_event") tasksRequest.reload();
  }, tasksRequest.reload);

  const moveTask = (task, id) => change.submit(async () => {
    const status = columnStatus(selectedBoard?.columns.find((column) => column.column_id === id));
    try {
      await api(`/api/tasks/${task.task_id}`, {
        method: "PATCH",
        body: { column_id: id, ...(status ? { status } : {}) },
      });
    } finally {
      tasksRequest.reload();
    }
  });

  const claim = (taskId) => change.submit(async () => {
    try {
      await api(`/api/tasks/${taskId}/claim`, { method: "POST" });
      toast("Задача закреплена за вами");
    } catch (error) {
      if (error.status === 409) toast("Задачу уже взял другой сотрудник", "error");
      else throw error;
    } finally {
      tasksRequest.reload();
    }
  });

  if (mode === "new") {
    return (
      <div className="page task-form-page">
        <div className="page-head"><h1 className="page-title">Создать задачу</h1></div>
        <div className="panel panel-pad">
          {canCreate
            ? <TaskForm currentUser={currentUser} onCreated={() => onNavigate("tasks-my")} onCancel={() => onNavigate("tasks-my")} />
            : <div className="notice notice-error">У вас нет права создавать задачи</div>}
        </div>
      </div>
    );
  }

  const columns = (selectedBoard?.columns || []).map((column) => ({ ...column, id: column.column_id }));
  const byColumn = Object.fromEntries(columns.map((column) => [column.id, []]));
  for (const task of tasks) {
    const column = columnForTask(task, columns);
    if (column) byColumn[column.id].push(task);
  }

  return (
    <div className="page">
      {mode === "boards" ? <>
        <div className="page-head">
          <h1 className="page-title">{selectedBoard?.name || "Общие задачи"}</h1>
          <div className="form-actions">
            {canManageTaskBoard(currentUser, selectedBoard) && <button className="btn btn-sm" onClick={() => setBoardEditor({ board: selectedBoard })}>Участники</button>}
            {boardId && <button className="btn btn-sm" onClick={() => onBoardChange("")}>Все доски</button>}
            {!selectedBoard && canCreateBoard && <button className="btn btn-primary btn-sm" onClick={() => setBoardEditor({})}>+ Новая доска</button>}
          </div>
        </div>
        <RequestState request={boardsRequest} empty={!boards.length ? "Досок пока нет" : ""} />
        {boardId && boardsRequest.data && !selectedBoard && <p className="notice notice-warning">Доска недоступна</p>}
        {selectedBoard ? <>
          <RequestState request={tasksRequest} />
          {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}
          {!tasksRequest.error && <KanbanBoard
            columns={columns}
            itemsByColumn={byColumn}
            getItemId={(task) => task.task_id}
            onMove={!change.pending ? moveTask : undefined}
            renderCard={(task) => (
              <button type="button" className="kanban-card" onClick={() => setActiveTask(task)}>
                <span className="kanban-card-title">{task.title}</span>
                <span className="kanban-card-meta">
                  <span className="badge">{task.priority}</span>
                  {task.deadline_at && <span className={`badge ${isOverdue(task.deadline_at, task.status === "done") ? "badge-danger" : ""}`}>{formatDay(task.deadline_at)}</span>}
                </span>
              </button>
            )}
          />}
        </> : (
          <div className="boards-grid">
            {boards.map((board) => (
              <button key={board.board_id} type="button" className="panel panel-pad board-link" onClick={() => onBoardChange(board.board_id)}>
                <strong>{board.name}</strong>
                <span className="muted">{board.description || "Открыть доску задач"}</span>
              </button>
            ))}
          </div>
        )}
      </> : <>
        <div className="page-head">
          <div>
            <h1 className="page-title">Мои задачи</h1>
            <p className="page-sub">Личные задачи и доступные задачи для ваших ролей</p>
          </div>
          <div className="tabs-row">
            {scopes.map(([id, label]) => (
              <button key={id} className={`tab-pill ${scope === id ? "active" : ""}`} aria-pressed={scope === id} onClick={() => setScope(id)}>{label}</button>
            ))}
            {canCreate && <button className="btn btn-primary btn-sm" onClick={() => onNavigate("tasks-new")}>+ Задача</button>}
          </div>
        </div>
        {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}
        <div className="panel app-table">
          <table className="data-table">
            <thead><tr><th>Задача</th><th>Приоритет</th><th>Статус</th><th>Дедлайн</th><th /></tr></thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.task_id}>
                  <td><button className="link-btn row-title" onClick={() => setActiveTask(task)}>{task.title}</button></td>
                  <td><span className="badge">{task.priority}</span></td>
                  <td><span className={`badge ${task.status === "done" ? "badge-success" : "badge-info"}`}>{TASK_STATUS_LABELS[task.status] || task.status}</span></td>
                  <td>{task.deadline_at
                    ? <span className={`badge ${isOverdue(task.deadline_at, task.status === "done") ? "badge-danger" : ""}`}>{formatDay(task.deadline_at)}</span>
                    : "—"}</td>
                  <td>
                    {canClaimTask(currentUser, task) && (
                        <button className="btn btn-primary btn-sm" disabled={change.pending} onClick={() => claim(task.task_id)}>Взять в работу</button>
                    )}
                  </td>
                </tr>
              ))}
              {(tasks.length === 0 || tasksRequest.error) && (
                <tr><td colSpan={5}><RequestState request={tasksRequest} empty="Задач пока нет" /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </>}
      <Pagination collection={tasksRequest} />
      {boardEditor && <BoardEditor {...boardEditor} onClose={() => setBoardEditor(null)} onSaved={boardsRequest.reload} />}
      {activeTask && (
        <TaskDetails
          key={activeTask.task_id}
          task={activeTask}
          users={usersRequest.data?.items}
          currentUser={currentUser}
          onClose={() => setActiveTask(null)}
          onChanged={tasksRequest.reload}
        />
      )}
      {notificationTaskId && <TaskFromNotification key={notificationTaskId} taskId={notificationTaskId} currentUser={currentUser}
        initialTab={notificationTaskTab} onClose={onCloseNotification} onChanged={tasksRequest.reload} />}
    </div>
  );
}
