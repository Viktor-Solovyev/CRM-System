import { useState } from "react";
import { can } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import { useApiResource } from "../../hooks/useApiResource";
import { BoardForm } from "./BoardEditor";
import BoardsTab from "./BoardsTab";
import EmployeesTasksTab from "./EmployeesTasksTab";
import MyTasksTab from "./MyTasksTab";
import TaskDetails from "./TaskDetails";
import TaskForm from "./TaskForm";
import TaskFromNotification from "./TaskFromNotification";
import { canCreateBoard, canSeeEmployeesTasks } from "./taskStatus";
import "./Tasks.css";

export default function Tasks({
  mode,
  onNavigate,
  currentUser,
  boardId,
  theme = "dark",
  initialBoardTaskId = null,
  onActiveBoardChange,
  onOpenBoard,
  onBoardChange,
  notificationTaskId,
  notificationTaskTab,
  onCloseNotification,
}) {
  const [activeTask, setActiveTask] = useState(null);
  const [createPreset, setCreatePreset] = useState(null);
  const [reloadSignal, setReloadSignal] = useState(0);

  const usersRequest = useApiResource("/api/users");
  const users = usersRequest.data?.items || [];
  const usersById = Object.fromEntries(users.map((u) => [u.user_id, u]));

  const canCreate = can(currentUser, "tasks.work_own");
  const canNewBoard = canCreateBoard(currentUser);
  const canSeeEmployees = canSeeEmployeesTasks(currentUser);
  const bumpReload = () => setReloadSignal((n) => n + 1);
  const openBoardHandler = onOpenBoard || ((bid) => onBoardChange?.(bid));

  if (mode === "new-board") {
    return (
      <div className="page tasks-page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Создать доску</h1>
            <p className="page-sub">Настройте открытую или закрытую канбан-доску, колонки и участников</p>
          </div>
        </div>
        <div className="panel panel-pad">
          {canNewBoard ? (
            <BoardForm
              onCancel={() => onNavigate("tasks-boards")}
              onSaved={(created) => {
                if (created?.board_id) onBoardChange?.(created.board_id);
                else onNavigate("tasks-boards");
              }}
            />
          ) : (
            <div className="notice notice-error">У вас нет права создавать доски задач</div>
          )}
        </div>
      </div>
    );
  }

  if (mode === "new") {
    return (
      <div className="page tasks-page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Создать задачу</h1>
            <p className="page-sub">Назначьте исполнителей, теги, срок и привяжите задачу к доске или сделке</p>
          </div>
        </div>
        <div className="panel panel-pad">
          {canCreate ? (
            <TaskForm
              currentUser={currentUser}
              onCancel={() => onNavigate("tasks-my")}
              onCreated={(created) => {
                if (created?.board_id) openBoardHandler(created.board_id);
                else onNavigate("tasks-my");
              }}
            />
          ) : (
            <div className="notice notice-error">У вас нет права создавать задачи</div>
          )}
        </div>
      </div>
    );
  }

  const normalizedMode = mode === "employees" && canSeeEmployees
    ? "employees"
    : (mode === "boards" ? "boards" : "my");

  return (
    <div className="page tasks-page">
      {normalizedMode === "my" && (
        <MyTasksTab
          currentUser={currentUser}
          usersById={usersById}
          onSelectTask={setActiveTask}
          onOpenBoard={openBoardHandler}
          onCreateTask={(preset) => setCreatePreset(preset || {})}
          reloadSignal={reloadSignal}
        />
      )}

      {normalizedMode === "boards" && (
        <BoardsTab
          currentUser={currentUser}
          usersById={usersById}
          boardId={boardId}
          theme={theme}
          initialBoardTaskId={initialBoardTaskId}
          onActiveBoardChange={onActiveBoardChange}
          onBoardChange={onBoardChange}
          onSelectTask={setActiveTask}
          onCreateTask={(preset) => setCreatePreset(preset || {})}
          reloadSignal={reloadSignal}
        />
      )}

      {normalizedMode === "employees" && (
        <EmployeesTasksTab
          currentUser={currentUser}
          usersById={usersById}
          theme={theme}
          onSelectTask={setActiveTask}
          onOpenBoard={openBoardHandler}
          onCreateTask={(preset) => setCreatePreset(preset || {})}
          reloadSignal={reloadSignal}
        />
      )}

      {createPreset && (
        <Modal title="Новая задача" onClose={() => setCreatePreset(null)}>
          <TaskForm
            currentUser={currentUser}
            initialBoardId={createPreset.initialBoardId || ""}
            initialColumnId={createPreset.initialColumnId || ""}
            initialAssigneeId={createPreset.initialAssigneeId || ""}
            initialStatus={createPreset.initialStatus || "open"}
            onCancel={() => setCreatePreset(null)}
            onCreated={() => {
              setCreatePreset(null);
              bumpReload();
            }}
          />
        </Modal>
      )}

      {activeTask && (
        <TaskDetails
          key={activeTask.task_id}
          task={activeTask}
          users={users}
          currentUser={currentUser}
          onClose={() => setActiveTask(null)}
          onOpenBoard={openBoardHandler}
          onChanged={bumpReload}
        />
      )}

      {notificationTaskId && (
        <TaskFromNotification
          key={notificationTaskId}
          taskId={notificationTaskId}
          currentUser={currentUser}
          initialTab={notificationTaskTab}
          onClose={onCloseNotification}
          onChanged={bumpReload}
        />
      )}
    </div>
  );
}
