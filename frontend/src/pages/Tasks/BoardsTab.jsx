import { useEffect, useState } from "react";
import { api, can } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import KanbanBoard from "../../components/KanbanBoard/KanbanBoard";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDay } from "../../utils/format";
import { toast } from "../../utils/toast";
import BoardAccessModal from "./BoardAccessModal";
import BoardEditor from "./BoardEditor";
import { AssigneeStack, CollapsibleTaskCategory } from "./TaskCardComponents";
import {
  canEditBoardColumns,
  canInviteTaskBoard,
  canManageTaskBoard,
  columnForTask,
  columnStatus,
  isTaskOverdue,
  overdueDurationText,
  sortTasksWithOverdueFirst,
} from "./taskStatus";

function BoardPreviewCard({ board, actionButton, onOpen }) {
  const isPrivate = board.visibility === "private";
  return (
    <article className="board-preview-card">
      <button type="button" className="board-preview-trigger" onClick={() => onOpen(board.board_id)}>
        <div className="board-preview-img-wrap">
          {board.preview_data_uri ? (
            <img
              className="board-preview-img"
              src={board.preview_data_uri}
              alt={`Превью доски ${board.name}`}
              loading="lazy"
            />
          ) : null}
        </div>
        <div className="board-card-head">
          <span className="board-card-title">
            <span className="task-board-dot" style={{ background: board.accent_color || "var(--accent)" }} />
            <span>{board.name}</span>
          </span>
          <span className="badge" title={isPrivate ? "Закрытая доска (по приглашению)" : "Открытая доска"}>
            <Icon name={isPrivate ? "lock" : "globe"} size={12} /> {isPrivate ? "Закрытая" : "Открытая"}
          </span>
        </div>
        {board.description && <span className="muted">{board.description}</span>}
      </button>
      <div className="board-card-foot">
        <div className="task-badges-row">
          <span className="badge">{board.task_count ?? 0} задач</span>
          {board.overdue_count > 0 && <span className="badge badge-danger">Просрочено: {board.overdue_count}</span>}
          <span className="badge">{board.member_count ?? board.member_ids?.length ?? 0} уч.</span>
        </div>
        {actionButton}
      </div>
    </article>
  );
}

export default function BoardsTab({
  currentUser,
  usersById,
  boardId,
  theme,
  initialBoardTaskId,
  onActiveBoardChange,
  onBoardChange,
  onSelectTask,
  onCreateTask,
  reloadSignal,
}) {
  const [boardEditor, setBoardEditor] = useState(null);
  const [accessModalBoard, setAccessModalBoard] = useState(null);
  const [deleteColumnTarget, setDeleteColumnTarget] = useState(null);
  const [newColumnName, setNewColumnName] = useState("");
  const [boardSearch, setBoardSearch] = useState("");
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  const change = useSubmit();

  const boardsRequest = useApiResource(`/api/boards?theme=${encodeURIComponent(theme || "dark")}&_r=${reloadSignal}`);
  const invitesRequest = useApiResource(`/api/boards/invites/my?_r=${reloadSignal}`);
  const boards = boardsRequest.data?.items || [];
  const selectedBoard = boards.find((b) => b.board_id === boardId) || null;
  const tasksRequest = usePagedCollection(selectedBoard ? `/api/tasks?board_id=${encodeURIComponent(boardId)}&_r=${reloadSignal}` : null);
  const tasks = tasksRequest.items;
  const invites = invitesRequest.data?.items || [];

  useEffect(() => {
    onActiveBoardChange?.(selectedBoard);
    return () => onActiveBoardChange?.(null);
  }, [selectedBoard, onActiveBoardChange]);

  useEffect(() => {
    if (initialBoardTaskId && tasks.length) {
      const target = tasks.find((t) => t.task_id === initialBoardTaskId);
      if (target) onSelectTask(target);
    }
  }, [initialBoardTaskId, tasks, onSelectTask]);

  const wsRooms = selectedBoard
    ? [`board:${selectedBoard.board_id}`, ...tasks.map((t) => `task:${t.task_id}`)]
    : [];
  useWebSocket(Boolean(selectedBoard), wsRooms, (event) => {
    if (event.type === "task_event" || event.type === "board_event") {
      tasksRequest.reload();
      boardsRequest.reload();
    }
  }, () => {
    tasksRequest.reload();
    boardsRequest.reload();
  });

  const joinBoard = (targetBoardId) => change.submit(async () => {
    await api(`/api/boards/${targetBoardId}/join`, { method: "POST" });
    toast("Вы вступили в доску");
    boardsRequest.reload();
  });

  const respondInvite = (inviteId, action) => change.submit(async () => {
    const res = await api(`/api/boards/invites/${inviteId}/respond`, {
      method: "POST",
      body: { action },
    });
    toast(action === "accept" ? "Приглашение принято" : "Приглашение отклонено");
    invitesRequest.reload();
    boardsRequest.reload();
    if (action === "accept" && res?.board_id) onBoardChange(res.board_id);
  });

  const leaveBoard = (targetBoardId) => change.submit(async () => {
    await api(`/api/boards/${targetBoardId}/members/${currentUser.user_id}`, { method: "DELETE" });
    toast("Вы вышли из доски");
    onBoardChange("");
    boardsRequest.reload();
  });

  const moveTask = (task, colId) => change.submit(async () => {
    const status = columnStatus(selectedBoard?.columns.find((column) => column.column_id === colId));
    try {
      await api(`/api/tasks/${task.task_id}`, {
        method: "PATCH",
        body: { column_id: colId, ...(status ? { status } : {}) },
      });
    } finally {
      tasksRequest.reload();
    }
  });

  const toggleTaskDone = (event, task) => {
    event.stopPropagation();
    const nextStatus = task.status === "done" ? "in_progress" : "done";
    change.submit(async () => {
      try {
        await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body: { status: nextStatus } });
      } finally {
        tasksRequest.reload();
      }
    });
  };

  const quickCreateTaskInColumn = (colId, title) => change.submit(async () => {
    await api("/api/tasks", {
      method: "POST",
      body: {
        title,
        board_id: selectedBoard.board_id,
        column_id: colId,
      },
    });
    toast("Задача добавлена");
    tasksRequest.reload();
  });

  const addColumnOnBoard = (event) => {
    event.preventDefault();
    const clean = newColumnName.trim();
    if (!clean || !selectedBoard) return;
    change.submit(async () => {
      await api(`/api/boards/${selectedBoard.board_id}/columns`, {
        method: "POST",
        body: { name: clean },
      });
      setNewColumnName("");
      toast("Колонка добавлена");
      boardsRequest.reload();
    });
  };

  const reorderColumns = (nextColumnIds) => change.submit(async () => {
    await api(`/api/boards/${selectedBoard.board_id}/columns/reorder`, {
      method: "PATCH",
      body: { column_ids: nextColumnIds },
    });
    boardsRequest.reload();
  });

  const renameColumn = (colId, nextName) => change.submit(async () => {
    await api(`/api/boards/${selectedBoard.board_id}/columns/${colId}`, {
      method: "PATCH",
      body: { name: nextName },
    });
    toast("Колонка переименована");
    boardsRequest.reload();
  });

  if (selectedBoard) {
    const filteredTasks = tasks.filter((t) => {
      if (hideDone && t.status === "done") return false;
      if (onlyOverdue && !isTaskOverdue(t)) return false;
      if (boardSearch.trim() && !String(t.title || "").toLowerCase().includes(boardSearch.trim().toLowerCase())) {
        return false;
      }
      return true;
    });

    const columns = (selectedBoard.columns || []).map((column) => ({ ...column, id: column.column_id }));
    const byColumn = Object.fromEntries(columns.map((column) => [column.id, []]));
    for (const task of filteredTasks) {
      const column = columnForTask(task, columns);
      if (column) byColumn[column.id].push(task);
    }
    for (const cid of Object.keys(byColumn)) {
      byColumn[cid] = sortTasksWithOverdueFirst(byColumn[cid]);
    }
    const isPrivate = selectedBoard.visibility === "private";
    const canManage = canManageTaskBoard(currentUser, selectedBoard);
    const canInvite = canInviteTaskBoard(currentUser, selectedBoard);
    const canEditCols = canEditBoardColumns(currentUser, selectedBoard);
    const canLeave = selectedBoard.is_member && selectedBoard.creator_id !== currentUser.user_id;
    const boardMemberIds = selectedBoard.member_ids || [];

    return (
      <div className="form-stack">
        <div className="tasks-toolbar board-open-toolbar">
          <div className="task-badges-row">
            <span className="board-card-title">
              <span className="task-board-dot" style={{ background: selectedBoard.accent_color || "var(--accent)" }} />
              <span>{selectedBoard.name}</span>
            </span>
            <span className="badge">
              <Icon name={isPrivate ? "lock" : "globe"} size={12} /> {isPrivate ? "Закрытая" : "Открытая"}
            </span>
            <button
              type="button"
              className="board-members-pill"
              onClick={() => canInvite && setAccessModalBoard(selectedBoard)}
              title="Участники доски"
            >
              <span className="assignee-stack">
                {boardMemberIds.slice(0, 4).map((uid) => {
                  const person = usersById[uid];
                  return (
                    <span key={uid} className="assignee-stack-item">
                      <Avatar name={person?.full_name || "?"} src={person?.avatar} size={22} />
                    </span>
                  );
                })}
                {boardMemberIds.length > 4 && (
                  <span className="assignee-stack-more">+{boardMemberIds.length - 4}</span>
                )}
              </span>
              <span>{boardMemberIds.length} уч.</span>
            </button>
          </div>

          <div className="board-toolbar-right">
            <input
              type="search"
              className="input board-search-input"
              placeholder="Фильтр задач на доске…"
              aria-label="Фильтр задач на доске"
              value={boardSearch}
              onChange={(e) => setBoardSearch(e.target.value)}
            />
            <button
              type="button"
              className={`tab-pill ${onlyOverdue ? "active" : ""}`}
              aria-pressed={onlyOverdue}
              onClick={() => setOnlyOverdue((v) => !v)}
            >
              Просроченные
            </button>
            <button
              type="button"
              className={`tab-pill ${hideDone ? "active" : ""}`}
              aria-pressed={hideDone}
              onClick={() => setHideDone((v) => !v)}
            >
              Скрыть готовые
            </button>
            {selectedBoard.can_join && (
              <button type="button" className="btn btn-primary btn-sm" disabled={change.pending} onClick={() => joinBoard(selectedBoard.board_id)}>
                Вступить
              </button>
            )}
            {canInvite && (
              <button type="button" className="btn btn-sm" onClick={() => setAccessModalBoard(selectedBoard)}>
                Участники и приглашения
              </button>
            )}
            {canLeave && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={change.pending} onClick={() => leaveBoard(selectedBoard.board_id)}>
                Покинуть
              </button>
            )}
            {canManage && (
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                title="Настройки доски"
                aria-label="Настройки доски"
                onClick={() => setBoardEditor({ board: selectedBoard })}
              >
                <Icon name="settings" size={16} />
              </button>
            )}
          </div>
        </div>

        <RequestState request={tasksRequest} />
        {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}
        {!tasksRequest.error && (
          <KanbanBoard
            columns={columns}
            itemsByColumn={byColumn}
            getItemId={(task) => task.task_id}
            onMove={!change.pending ? moveTask : undefined}
            onReorderColumns={canEditCols && !change.pending ? reorderColumns : undefined}
            onRenameColumn={canEditCols && !change.pending ? renameColumn : undefined}
            onDeleteColumn={canEditCols && !change.pending ? (col) => setDeleteColumnTarget(col) : undefined}
            onQuickCreateInColumn={can(currentUser, "tasks.work_own") && !change.pending ? quickCreateTaskInColumn : undefined}
            onCreateInColumn={can(currentUser, "tasks.work_own")
              ? (colId) => onCreateTask({ initialBoardId: selectedBoard.board_id, initialColumnId: colId })
              : undefined}
            createLabel="+ Задача"
            boardFooter={canEditCols ? (
              <form className="kanban-col add-column-card" onSubmit={addColumnOnBoard}>
                <strong>Добавить колонку</strong>
                <input
                  type="text"
                  className="input"
                  placeholder="Название колонки…"
                  maxLength={120}
                  value={newColumnName}
                  onChange={(e) => setNewColumnName(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={change.pending || !newColumnName.trim()}>
                  + Добавить колонку
                </button>
              </form>
            ) : null}
            renderCard={(task) => {
              const overdue = isTaskOverdue(task);
              const done = task.status === "done";
              const creator = usersById[task.creator_id];
              return (
                <div className={`kanban-card board-task-card ${overdue ? "is-overdue" : ""} ${done ? "is-done" : ""}`}>
                  <div className="board-task-card-head">
                    {can(currentUser, "tasks.work_own") && (
                      <button
                        type="button"
                        className={`task-done-toggle ${done ? "checked" : ""}`}
                        title={done ? "Вернуть в работу" : "Отметить выполненной"}
                        aria-label={done ? "Вернуть в работу" : "Отметить выполненной"}
                        onClick={(e) => toggleTaskDone(e, task)}
                      >
                        {done ? "✓" : ""}
                      </button>
                    )}
                    <button type="button" className="board-task-open" onClick={() => onSelectTask(task)}>
                      <span className={`kanban-card-title ${done ? "is-strike" : ""}`}>{task.title}</span>
                    </button>
                  </div>
                  {Array.isArray(task.tags) && task.tags.length > 0 && (
                    <div className="task-tags-row">
                      {task.tags.slice(0, 4).map((tag) => (
                        <span key={tag} className="task-tag-pill">{tag}</span>
                      ))}
                    </div>
                  )}
                  <span className="kanban-card-meta">
                    <span className="badge">{task.priority}</span>
                    {overdue && <span className="badge badge-danger">{overdueDurationText(task.deadline_at)}</span>}
                    {task.deadline_at && !overdue && <span className="badge">{formatDay(task.deadline_at)}</span>}
                  </span>
                  <span className="kanban-card-people">
                    <span>От: {creator?.full_name?.split(" ")[0] || "—"}</span>
                    <AssigneeStack task={task} usersById={usersById} size={20} />
                  </span>
                </div>
              );
            }}
          />
        )}
        <Pagination collection={tasksRequest} />

        {boardEditor && (
          <BoardEditor
            {...boardEditor}
            onClose={() => setBoardEditor(null)}
            onSaved={boardsRequest.reload}
            onDeleted={() => {
              onBoardChange("");
              boardsRequest.reload();
            }}
          />
        )}
        {accessModalBoard && (
          <BoardAccessModal
            board={accessModalBoard}
            currentUser={currentUser}
            onClose={() => setAccessModalBoard(null)}
            onSaved={boardsRequest.reload}
          />
        )}
        {deleteColumnTarget && (
          <ConfirmAction
            title="Удаление колонки"
            buttonLabel="Удалить колонку"
            onClose={() => setDeleteColumnTarget(null)}
            onConfirm={async () => {
              await api(`/api/boards/${selectedBoard.board_id}/columns/${deleteColumnTarget.id}`, { method: "DELETE" });
              toast("Колонка удалена, задачи перенесены");
              boardsRequest.reload();
              tasksRequest.reload();
            }}
          >
            <p>Удалить колонку «{deleteColumnTarget.name}»? Все задачи из неё автоматически перенесутся в соседнюю колонку.</p>
          </ConfirmAction>
        )}
      </div>
    );
  }

  const myBoards = boards.filter((b) => b.is_member || (can(currentUser, "*") && b.visibility === "private"));
  const openBoards = boards.filter((b) => !myBoards.some((mb) => mb.board_id === b.board_id) && b.visibility === "public");
  const canSeeOpenCatalog = can(currentUser, "boards.view");

  return (
    <div className="boards-sections">
      {boardId && boardsRequest.data && !selectedBoard && (
        <p className="notice notice-warning">Эта доска недоступна или требует персонального приглашения.</p>
      )}
      {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}
      <RequestState request={boardsRequest} />

      {invites.length > 0 && (
        <section className="board-invites-banner" aria-label="Персональные приглашения на доски">
          <strong>Персональные приглашения на закрытые доски ({invites.length})</strong>
          {invites.map((inv) => {
            const inviter = usersById[inv.invited_by];
            return (
              <div key={inv.invite_id} className="board-invite-row">
                <span className="task-person-inline">
                  <span className="task-board-dot" style={{ background: inv.accent_color || "var(--accent)" }} />
                  <span>
                    <strong>{inv.board_name}</strong>
                    <span className="muted"> · пригласил {inviter?.full_name || "коллега"}</span>
                  </span>
                </span>
                <div className="form-actions">
                  <button type="button" className="btn btn-primary btn-sm" disabled={change.pending} onClick={() => respondInvite(inv.invite_id, "accept")}>
                    Принять
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={change.pending} onClick={() => respondInvite(inv.invite_id, "decline")}>
                    Отклонить
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <CollapsibleTaskCategory title="Мои доски" count={myBoards.length} tone="accent" defaultOpen>
        {myBoards.length ? (
          <div className="boards-cards-grid">
            {myBoards.map((board) => (
              <BoardPreviewCard
                key={board.board_id}
                board={board}
                onOpen={onBoardChange}
                actionButton={
                  <button type="button" className="btn btn-sm" onClick={() => onBoardChange(board.board_id)}>
                    Открыть
                  </button>
                }
              />
            ))}
          </div>
        ) : (
          <p className="muted">Вы пока не состоите ни в одной доске.</p>
        )}
      </CollapsibleTaskCategory>

      {canSeeOpenCatalog && (
        <CollapsibleTaskCategory title="Открытые доски (можно вступить)" count={openBoards.length} tone="info" defaultOpen>
          {openBoards.length ? (
            <div className="boards-cards-grid">
              {openBoards.map((board) => (
                <BoardPreviewCard
                  key={board.board_id}
                  board={board}
                  onOpen={onBoardChange}
                  actionButton={
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={change.pending}
                      onClick={(e) => {
                        e.stopPropagation();
                        joinBoard(board.board_id);
                      }}
                    >
                      Вступить
                    </button>
                  }
                />
              ))}
            </div>
          ) : (
            <p className="muted">Нет других открытых досок для вступления.</p>
          )}
        </CollapsibleTaskCategory>
      )}
    </div>
  );
}
