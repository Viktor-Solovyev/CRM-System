import { useEffect, useMemo, useState } from "react";
import { api, can } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import RequestState from "../../components/RequestState/RequestState";
import SearchInput from "../../components/SearchInput/SearchInput";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import {
  PersonalKanbanBoard,
  TaskCategoryCard,
} from "./TaskCardComponents";
import { canWorkTask, sortTasksWithOverdueFirst } from "./taskStatus";

export default function EmployeesTasksTab({
  currentUser,
  usersById,
  theme,
  onSelectTask,
  onOpenBoard,
  onCreateTask,
  reloadSignal,
}) {
  const [search, setSearch] = useState("");
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [subTab, setSubTab] = useState("personal");
  const [personalView, setPersonalView] = useState("kanban");
  const change = useSubmit();

  const employeesRequest = useApiResource(`/api/tasks/employees?_r=${reloadSignal}`);
  const orgScope = useApiResource("/api/org/scope").data;
  const allEmployees = employeesRequest.data?.items || [];
  const departments = employeesRequest.data?.departments || [];

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEmployees.filter((emp) => {
      if (onlyOverdue && !(emp.overdue_count > 0)) return false;
      if (q && !String(emp.full_name || "").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allEmployees, search, onlyOverdue]);

  const activeEmployeeId = useMemo(() => {
    if (selectedUserId && filteredEmployees.some((e) => e.user_id === selectedUserId)) return selectedUserId;
    const other = filteredEmployees.find((e) => e.user_id !== currentUser.user_id);
    return (other || filteredEmployees[0])?.user_id || "";
  }, [selectedUserId, filteredEmployees, currentUser.user_id]);

  useEffect(() => {
    if (!selectedUserId && activeEmployeeId) setSelectedUserId(activeEmployeeId);
  }, [selectedUserId, activeEmployeeId]);

  const workspaceRequest = useApiResource(
    activeEmployeeId
      ? `/api/tasks/employees/${encodeURIComponent(activeEmployeeId)}?theme=${encodeURIComponent(theme || "dark")}&_r=${reloadSignal}`
      : null,
  );

  const groupedByDept = useMemo(() => {
    const deptNameById = Object.fromEntries(departments.map((d) => [d.department_id, d.name]));
    const groups = new Map();
    for (const emp of filteredEmployees) {
      const empDepts = emp.departments?.length ? emp.departments : [{ department_id: "none", name: "Без отдела" }];
      const primary = empDepts[0];
      const key = primary.department_id;
      const label = deptNameById[key] || primary.name || "Без отдела";
      if (!groups.has(key)) groups.set(key, { id: key, name: label, items: [] });
      groups.get(key).items.push(emp);
    }
    return Array.from(groups.values());
  }, [filteredEmployees, departments]);

  const selectedEmployee = allEmployees.find((e) => e.user_id === activeEmployeeId);
  const empTasks = workspaceRequest.data?.tasks || [];
  const empBoards = workspaceRequest.data?.boards || [];

  const moveStatus = (task, nextStatus) => change.submit(async () => {
    try {
      await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body: { status: nextStatus } });
    } finally {
      workspaceRequest.reload();
      employeesRequest.reload();
    }
  });

  const canAssignToSelected = useMemo(() => {
    if (!can(currentUser, "tasks.work_own") || !selectedEmployee) return false;
    if (can(currentUser, "tasks.assign_other_departments")) return true;
    const allowed = new Set([
      currentUser.user_id,
      ...(orgScope?.own_department_user_ids || []),
      ...((can(currentUser, "tasks.work_subdepartments") || can(currentUser, "tasks.view_subdepartments"))
        ? (orgScope?.subdepartment_user_ids || [])
        : []),
    ]);
    return allowed.has(selectedEmployee.user_id);
  }, [currentUser, selectedEmployee, orgScope]);

  return (
    <div className="form-stack">
      <RequestState request={employeesRequest} />
      <div className="employees-workspace">
        <aside className="employees-tree-panel" aria-label="Сотрудники и отделы">
          <SearchInput
            aria-label="Поиск сотрудника"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label className="task-person-inline">
            <input type="checkbox" checked={onlyOverdue} onChange={(e) => setOnlyOverdue(e.target.checked)} />
            <span>Только с просрочками</span>
          </label>
          {groupedByDept.length ? groupedByDept.map((group) => (
            <div key={group.id} className="emp-dept-group">
              <div className="emp-dept-label">{group.name}</div>
              {group.items.map((emp) => (
                <button
                  key={emp.user_id}
                  type="button"
                  className={`emp-list-btn ${emp.user_id === activeEmployeeId ? "active" : ""}`}
                  onClick={() => setSelectedUserId(emp.user_id)}
                >
                  <span className="emp-list-person">
                    <Avatar name={emp.full_name} src={emp.avatar} size={28} />
                    <span className="emp-list-name">
                      <strong>{emp.full_name}</strong>
                      <span>{emp.roles?.map((r) => r.name).join(", ") || "Сотрудник"}</span>
                    </span>
                  </span>
                  <span className="emp-counters">
                    <span className="badge">{emp.active_count ?? 0}</span>
                    {emp.overdue_count > 0 && <span className="badge badge-danger">{emp.overdue_count}!</span>}
                  </span>
                </button>
              ))}
            </div>
          )) : <p className="muted">Нет доступных сотрудников по выбранному фильтру.</p>}
        </aside>

        <section className="employee-detail-panel">
          {selectedEmployee ? (
            <>
              <div className="employee-detail-head">
                <div className="emp-list-person">
                  <Avatar name={selectedEmployee.full_name} src={selectedEmployee.avatar} size={40} />
                  <div>
                    <strong>{selectedEmployee.full_name}</strong>
                    <div className="task-badges-row">
                      <span className="badge">Активных: {selectedEmployee.active_count ?? 0}</span>
                      <span className="badge badge-info">В работе: {selectedEmployee.in_progress_count ?? 0}</span>
                      {selectedEmployee.overdue_count > 0 && (
                        <span className="badge badge-danger">Просрочено: {selectedEmployee.overdue_count}</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="form-actions">
                  {canAssignToSelected && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onCreateTask({ initialAssigneeId: selectedEmployee.user_id })}
                    >
                      + Поставить задачу
                    </button>
                  )}
                </div>
              </div>

              <div className="tasks-toolbar">
                <div className="tabs-row">
                  <button
                    type="button"
                    className={`tab-pill ${subTab === "personal" ? "active" : ""}`}
                    onClick={() => setSubTab("personal")}
                  >
                    Персональная доска
                  </button>
                  <button
                    type="button"
                    className={`tab-pill ${subTab === "boards" ? "active" : ""}`}
                    onClick={() => setSubTab("boards")}
                  >
                    Командные доски ({empBoards.length})
                  </button>
                </div>
                {subTab === "personal" && (
                  <div className="tabs-row">
                    <button
                      type="button"
                      className={`tab-pill ${personalView === "kanban" ? "active" : ""}`}
                      onClick={() => setPersonalView("kanban")}
                    >
                      Канбан
                    </button>
                    <button
                      type="button"
                      className={`tab-pill ${personalView === "list" ? "active" : ""}`}
                      onClick={() => setPersonalView("list")}
                    >
                      Список
                    </button>
                  </div>
                )}
              </div>

              <RequestState request={workspaceRequest} />
              {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}

              {subTab === "personal" ? (
                personalView === "kanban" ? (
                  <PersonalKanbanBoard
                    tasks={empTasks}
                    usersById={usersById}
                    onSelectTask={onSelectTask}
                    onMoveStatus={!change.pending ? moveStatus : undefined}
                    canMoveTask={(task) => canWorkTask(currentUser, task, orgScope)}
                    onOpenBoard={onOpenBoard}
                  />
                ) : (
                  <div className="task-categories">
                    {empTasks.length ? (
                      sortTasksWithOverdueFirst(empTasks).map((task) => (
                        <TaskCategoryCard
                          key={task.task_id}
                          task={task}
                          usersById={usersById}
                          currentUser={currentUser}
                          onSelectTask={onSelectTask}
                          onOpenBoard={onOpenBoard}
                        />
                      ))
                    ) : <p className="muted">У сотрудника пока нет видимых задач.</p>}
                  </div>
                )
              ) : (
                empBoards.length ? (
                  <div className="boards-cards-grid">
                    {empBoards.map((board) => (
                      <article key={board.board_id} className="board-preview-card">
                        <button type="button" className="board-preview-trigger" onClick={() => onOpenBoard(board.board_id)}>
                          <div className="board-preview-img-wrap">
                            {board.preview_data_uri ? (
                              <img className="board-preview-img" src={board.preview_data_uri} alt={board.name} />
                            ) : null}
                          </div>
                          <div className="board-card-head">
                            <span className="board-card-title">
                              <span className="task-board-dot" style={{ background: board.accent_color || "var(--accent)" }} />
                              <span>{board.name}</span>
                            </span>
                            <span className="badge">
                              <Icon name={board.visibility === "private" ? "lock" : "globe"} size={12} />{" "}
                              {board.visibility === "private" ? "Закрытая" : "Открытая"}
                            </span>
                          </div>
                        </button>
                      </article>
                    ))}
                  </div>
                ) : <p className="muted">Сотрудник не участвует в доступных для просмотра досках.</p>
              )}
            </>
          ) : (
            <p className="muted">Выберите сотрудника слева, чтобы открыть его персональную доску и задачи.</p>
          )}
        </section>
      </div>
    </div>
  );
}
