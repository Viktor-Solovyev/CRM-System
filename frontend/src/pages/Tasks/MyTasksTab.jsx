import { useMemo, useState } from "react";
import { api, can } from "../../api/client";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import {
  CollapsibleTaskCategory,
  PersonalKanbanBoard,
  TaskCategoryCard,
} from "./TaskCardComponents";
import { buildMyTaskCategories, canWorkTask } from "./taskStatus";

export default function MyTasksTab({
  currentUser,
  usersById,
  onSelectTask,
  onOpenBoard,
  onCreateTask,
  reloadSignal,
}) {
  const [viewMode, setViewMode] = useState("list");
  const [search, setSearch] = useState("");
  const change = useSubmit();

  const querySuffix = search.trim() ? `&q=${encodeURIComponent(search.trim())}` : "";
  const myRequest = usePagedCollection(`/api/tasks?scope=my&limit=100${querySuffix}&_r=${reloadSignal}`);
  const roleRequest = usePagedCollection(`/api/tasks?scope=role&limit=100${querySuffix}&_r=${reloadSignal}`);
  const createdRequest = usePagedCollection(`/api/tasks?scope=created&limit=100${querySuffix}&_r=${reloadSignal}`);
  const orgScope = useApiResource("/api/org/scope").data;

  const reloadAll = () => {
    myRequest.reload();
    roleRequest.reload();
    createdRequest.reload();
  };

  const claim = (taskId) => change.submit(async () => {
    try {
      await api(`/api/tasks/${taskId}/claim`, { method: "POST" });
      toast("Задача закреплена за вами");
    } catch (error) {
      if (error.status === 409) toast("Задачу уже взял другой сотрудник", "error");
      else throw error;
    } finally {
      reloadAll();
    }
  });

  const moveStatus = (task, nextStatus) => change.submit(async () => {
    try {
      await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body: { status: nextStatus } });
    } finally {
      reloadAll();
    }
  });

  const categories = useMemo(
    () => buildMyTaskCategories(myRequest.items, roleRequest.items, createdRequest.items, currentUser.user_id),
    [myRequest.items, roleRequest.items, createdRequest.items, currentUser.user_id],
  );

  return (
    <div className="form-stack">
      <div className="tasks-toolbar">
        <div className="tasks-search-wrap">
          <input
            type="search"
            className="input tasks-search-input"
            placeholder="Поиск по моим задачам…"
            aria-label="Поиск по моим задачам"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="tabs-row">
          <button
            type="button"
            className={`tab-pill ${viewMode === "list" ? "active" : ""}`}
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
          >
            Категории
          </button>
          <button
            type="button"
            className={`tab-pill ${viewMode === "kanban" ? "active" : ""}`}
            aria-pressed={viewMode === "kanban"}
            onClick={() => setViewMode("kanban")}
          >
            Канбан
          </button>
        </div>
      </div>

      {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}
      <RequestState request={myRequest} />

      {viewMode === "kanban" ? (
        <PersonalKanbanBoard
          tasks={myRequest.items}
          usersById={usersById}
          onSelectTask={onSelectTask}
          onMoveStatus={!change.pending ? moveStatus : undefined}
          canMoveTask={(task) => canWorkTask(currentUser, task, orgScope) || task.assignee_user_id === currentUser.user_id || task.taken_by_user_id === currentUser.user_id}
          onCreateInColumn={can(currentUser, "tasks.work_own") ? (status) => onCreateTask({ initialStatus: status }) : undefined}
          onOpenBoard={onOpenBoard}
        />
      ) : (
        <div className="task-categories">
          {categories.map((cat) => (
            <CollapsibleTaskCategory
              key={cat.id}
              title={cat.title}
              count={cat.items.length}
              tone={cat.tone}
              defaultOpen={cat.defaultOpen}
            >
              {cat.items.length ? (
                cat.items.map((task) => (
                  <TaskCategoryCard
                    key={`${cat.id}-${task.task_id}`}
                    task={task}
                    usersById={usersById}
                    currentUser={currentUser}
                    onSelectTask={onSelectTask}
                    onOpenBoard={onOpenBoard}
                    onClaim={claim}
                    claimPending={change.pending}
                  />
                ))
              ) : (
                <p className="muted">{cat.emptyText}</p>
              )}
            </CollapsibleTaskCategory>
          ))}
        </div>
      )}
    </div>
  );
}
