import { useState } from "react";
import { api, can } from "../../api/client";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { deadlineFromDate } from "../../utils/format";
import { toast } from "../../utils/toast";

export default function TaskForm({
  linkedDeal,
  initialBoardId = "",
  initialColumnId = "",
  initialAssigneeId = "",
  initialStatus = "open",
  currentUser,
  onCreated,
  onCancel,
}) {
  const [draft, setDraft] = useState({
    title: "",
    description: "",
    priority: "Средний",
    status: initialStatus || "open",
    deadline_at: "",
    deal_id: linkedDeal?.deal_id || "",
    board_id: initialBoardId || "",
    column_id: initialColumnId || "",
    assignee_user_id: initialAssigneeId || "",
    co_assignee_ids: [],
    assignee_role_id: "",
    tags: [],
  });
  const [tagInput, setTagInput] = useState("");
  const usersRequest = useApiResource("/api/users");
  const rolesRequest = useApiResource("/api/org/roles");
  const orgScopeRequest = useApiResource("/api/org/scope");
  const boardsRequest = useApiResource("/api/boards");
  const canLinkDeal = can(currentUser, "pipelines.view") || can(currentUser, "deals.work_own") || can(currentUser, "deals.view_department");
  const dealsRequest = useApiResource(!linkedDeal && canLinkDeal ? "/api/deals?status=open" : null);
  const { pending, error, submit } = useSubmit();

  const set = (name, value) => setDraft((current) => ({ ...current, [name]: value }));
  const setAssignee = (assignee_user_id, assignee_role_id) => setDraft((current) => ({
    ...current,
    assignee_user_id,
    assignee_role_id,
    co_assignee_ids: current.co_assignee_ids.filter((id) => id !== assignee_user_id),
  }));

  const canAssignAny = can(currentUser, "tasks.assign_other_departments");
  const canSubdepts = can(currentUser, "tasks.view_subdepartments") || can(currentUser, "tasks.work_subdepartments");
  const orgScope = orgScopeRequest.data;
  const allowedAssigneeIds = orgScope
    ? new Set([
      currentUser.user_id,
      ...(orgScope.own_department_user_ids || []),
      ...(canSubdepts ? (orgScope.subdepartment_user_ids || []) : []),
    ])
    : null;
  const allActiveUsers = usersRequest.data?.items?.filter((user) => user.is_active !== false) || [];
  const users = !canAssignAny && allowedAssigneeIds
    ? allActiveUsers.filter((user) => allowedAssigneeIds.has(user.user_id))
    : allActiveUsers;
  const availableRoles = (rolesRequest.data?.items || []).filter((role) => (
    canAssignAny || currentUser.role_ids?.includes(role.role_id)
  ));
  const availableBoards = boardsRequest.data?.items || [];
  const selectedBoard = availableBoards.find((b) => b.board_id === draft.board_id);
  const primaryForCoList = draft.assignee_user_id || (!draft.assignee_role_id ? currentUser.user_id : "");

  const toggleCoAssignee = (uid) => {
    setDraft((current) => {
      const exists = current.co_assignee_ids.includes(uid);
      return {
        ...current,
        assignee_role_id: "",
        co_assignee_ids: exists
          ? current.co_assignee_ids.filter((id) => id !== uid)
          : [...current.co_assignee_ids, uid],
      };
    });
  };

  const options = (items, id, name) => items.map((item) => (
    <option key={item[id]} value={item[id]}>{item[name]}</option>
  ));

  return (
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      submit(async () => {
        const title = draft.title.trim();
        if (!title) throw new Error("Введите название задачи.");
        const assigneeIds = [];
        if (!draft.assignee_role_id) {
          const lead = draft.assignee_user_id || currentUser.user_id;
          assigneeIds.push(lead);
          for (const cid of draft.co_assignee_ids) {
            if (cid && !assigneeIds.includes(cid)) assigneeIds.push(cid);
          }
        }
        const task = await api("/api/tasks", {
          method: "POST",
          body: {
            title,
            description: draft.description,
            priority: draft.priority,
            status: draft.status,
            deadline_at: deadlineFromDate(draft.deadline_at),
            deal_id: draft.deal_id || null,
            board_id: draft.board_id || null,
            column_id: draft.board_id && draft.column_id ? draft.column_id : null,
            assignee_user_id: assigneeIds[0] || null,
            assignee_ids: assigneeIds,
            assignee_role_id: draft.assignee_role_id || null,
            tags: draft.tags,
          },
        });
        toast("Задача создана");
        onCreated(task);
      });
    }}>
      <label className="field">
        Название задачи
        <input className="input" required maxLength={255} value={draft.title} onChange={(event) => set("title", event.target.value)} />
      </label>
      <label className="field">
        Описание
        <textarea className="textarea" maxLength={3000} value={draft.description} onChange={(event) => set("description", event.target.value)} />
      </label>
      <div className="field-pair">
        <label className="field">
          Исполнитель
          <select className="select" value={draft.assignee_user_id} onChange={(event) => setAssignee(event.target.value, "")}>
            <option value="">{draft.assignee_role_id ? "Назначено на роль" : "По умолчанию — я"}</option>
            {users.map((user) => <option key={user.user_id} value={user.user_id}>{user.full_name}</option>)}
          </select>
        </label>
        <label className="field">
          Роль исполнителя
          <select className="select" value={draft.assignee_role_id} onChange={(event) => setAssignee("", event.target.value)}>
            <option value="">Не выбрана</option>
            {options(availableRoles, "role_id", "name")}
          </select>
        </label>
      </div>
      {!draft.assignee_role_id && users.length > 1 && (
        <div className="field">
          <span>Соисполнители (опционально)</span>
          <div className="coassignees-grid">
            {users.filter((u) => u.user_id !== primaryForCoList).map((u) => {
              const checked = draft.co_assignee_ids.includes(u.user_id);
              return (
                <button
                  key={u.user_id}
                  type="button"
                  className={`coassignee-chip ${checked ? "checked" : ""}`}
                  aria-pressed={checked}
                  onClick={() => toggleCoAssignee(u.user_id)}
                >
                  {checked ? "✓ " : "+ "}
                  {u.full_name}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {!canAssignAny && (
        <p className="muted">Назначение задач ограничено вашим отделом (без права постановки другим отделам).</p>
      )}
      <div className="field-pair">
        {(linkedDeal || canLinkDeal) && <label className="field">
          Сделка
          <select className="select" value={draft.deal_id} disabled={Boolean(linkedDeal)} onChange={(event) => set("deal_id", event.target.value)}>
            {linkedDeal
              ? <option value={linkedDeal.deal_id}>{linkedDeal.title}</option>
              : <><option value="">Без сделки</option>{options(dealsRequest.data?.items || [], "deal_id", "title")}</>}
          </select>
        </label>}
        <label className="field">
          Доска задач
          <select
            className="select"
            value={draft.board_id}
            onChange={(event) => setDraft((curr) => ({ ...curr, board_id: event.target.value, column_id: "" }))}
          >
            <option value="">Личная / без доски</option>
            {options(availableBoards, "board_id", "name")}
          </select>
        </label>
      </div>
      {selectedBoard && (
        <label className="field">
          Колонка на доске
          <select className="select" value={draft.column_id} onChange={(event) => set("column_id", event.target.value)}>
            <option value="">Первая колонка по умолчанию</option>
            {(selectedBoard.columns || []).map((col) => (
              <option key={col.column_id} value={col.column_id}>{col.name}</option>
            ))}
          </select>
        </label>
      )}
      <div className="field-pair">
        <label className="field">
          Приоритет
          <select className="select" value={draft.priority} onChange={(event) => set("priority", event.target.value)}>
            <option>Низкий</option><option>Средний</option><option>Срочно</option>
          </select>
        </label>
        <label className="field">
          Дедлайн
          <input type="date" className="input" value={draft.deadline_at} onChange={(event) => set("deadline_at", event.target.value)} />
          <small className="muted">До конца дня по местному времени</small>
        </label>
      </div>
      <div className="field">
        <span>Теги (опционально)</span>
        <div className="task-tags-row">
          {["срочно", "договор", "звонок", "документы", "согласование"].map((preset) => {
            const active = draft.tags.includes(preset);
            return (
              <button
                key={preset}
                type="button"
                className={`coassignee-chip ${active ? "checked" : ""}`}
                onClick={() => set("tags", active ? draft.tags.filter((t) => t !== preset) : [...draft.tags, preset])}
              >
                {active ? "✓ " : "+ "}{preset}
              </button>
            );
          })}
        </div>
        <div className="board-column-row">
          <input
            type="text"
            className="input"
            placeholder="Свой тег…"
            maxLength={40}
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const t = tagInput.trim();
                if (t && !draft.tags.includes(t)) set("tags", [...draft.tags, t]);
                setTagInput("");
              }
            }}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              const t = tagInput.trim();
              if (t && !draft.tags.includes(t)) set("tags", [...draft.tags, t]);
              setTagInput("");
            }}
          >
            Добавить тег
          </button>
        </div>
        {draft.tags.length > 0 && (
          <div className="task-tags-row">
            {draft.tags.map((t) => (
              <button
                key={t}
                type="button"
                className="task-tag-pill"
                onClick={() => set("tags", draft.tags.filter((x) => x !== t))}
                title="Убрать тег"
              >
                {t} ×
              </button>
            ))}
          </div>
        )}
      </div>
      {[usersRequest, rolesRequest, dealsRequest, boardsRequest].map((request, index) => request.error
        ? <RequestState key={index} request={request} />
        : null)}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="form-actions">
        {onCancel && <button type="button" className="btn" onClick={onCancel} disabled={pending}>Отмена</button>}
        <button className="btn btn-primary" disabled={pending}>Создать задачу</button>
      </div>
    </form>
  );
}
