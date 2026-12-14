import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import KanbanBoard from "../../components/KanbanBoard/KanbanBoard";
import Modal from "../../components/Modal/Modal";
import { formatDateTime, formatDay, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";

export default function Tasks({ mode, onNavigate }) {
  const [scope, setScope] = useState("my");
  const [tasks, setTasks] = useState([]);
  const [boards, setBoards] = useState([]);
  const [selectedBoard, setSelectedBoard] = useState(null);
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [deals, setDeals] = useState([]);

  const [newTask, setNewTask] = useState({
    title: "",
    description: "",
    priority: "Средний",
    deadline_at: "",
    deal_id: "",
    board_id: "",
    assignee_user_id: "",
    assignee_role_id: "",
  });
  const [newBoardName, setNewBoardName] = useState("");
  const [openBoardModal, setOpenBoardModal] = useState(false);

  const [activeTask, setActiveTask] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [uRes, rRes, dRes, bRes] = await Promise.all([
        api("/api/users"),
        api("/api/org/roles"),
        api("/api/deals?status=open"),
        api("/api/boards"),
      ]);
      setUsers(uRes.items || []);
      setRoles(rRes.items || []);
      setDeals(dRes.items || []);
      setBoards(bRes.items || []);

      if (mode === "my") {
        const tRes = await api(`/api/tasks?scope=${scope}`);
        setTasks(tRes.items || []);
      } else if (mode === "boards" && selectedBoard) {
        const tRes = await api(`/api/tasks?board_id=${selectedBoard.board_id}`);
        setTasks(tRes.items || []);
      }
    } catch (err) {
      toast(err.message, "error");
    }
  }, [mode, scope, selectedBoard]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openTaskModal = async (task) => {
    setActiveTask(task);
    try {
      const res = await api(`/api/chats/task/${task.task_id}/messages`);
      setChatMessages(res.items || []);
    } catch {
      /* ignore */
    }
  };

  const handleClaim = async (taskId) => {
    try {
      await api(`/api/tasks/${taskId}/claim`, { method: "POST" });
      toast("Задача закреплена за вами");
      loadData();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleCreateTask = async (e) => {
    e.preventDefault();
    try {
      await api("/api/tasks", {
        method: "POST",
        body: {
          title: newTask.title,
          description: newTask.description,
          priority: newTask.priority,
          deadline_at: newTask.deadline_at ? new Date(newTask.deadline_at).toISOString() : null,
          deal_id: newTask.deal_id || null,
          board_id: newTask.board_id || null,
          assignee_user_id: newTask.assignee_user_id || null,
          assignee_role_id: newTask.assignee_role_id || null,
        },
      });
      toast("Задача создана");
      setNewTask({ title: "", description: "", priority: "Средний", deadline_at: "", deal_id: "", board_id: "", assignee_user_id: "", assignee_role_id: "" });
      onNavigate("tasks-my");
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleCreateBoard = async (e) => {
    e.preventDefault();
    try {
      await api("/api/boards", { method: "POST", body: { name: newBoardName.trim(), scope_type: "team" } });
      toast("Доска создана");
      setNewBoardName("");
      setOpenBoardModal(false);
      loadData();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const sendTaskMessage = async (e) => {
    e.preventDefault();
    if (!chatInput.trim() || !activeTask) return;
    try {
      const msg = await api(`/api/chats/task/${activeTask.task_id}/messages`, {
        method: "POST",
        body: { body: chatInput.trim(), mention_user_ids: [] },
      });
      setChatMessages((prev) => [...prev, msg]);
      setChatInput("");
    } catch (err) {
      toast(err.message, "error");
    }
  };

  if (mode === "new") {
    return (
      <div className="page" style={{ maxWidth: 680 }}>
        <div className="page-head">
          <div>
            <h1 className="page-title">Создать задачу</h1>
            <p className="page-sub">Можно назначить на сотрудника, авторскую роль или привязать к сделке</p>
          </div>
        </div>
        <form className="panel panel-pad" onSubmit={handleCreateTask} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="field">
            <label>Название задачи *</label>
            <input className="input" value={newTask.title} onChange={(e) => setNewTask({ ...newTask, title: e.target.value })} required />
          </div>
          <div className="field">
            <label>Описание</label>
            <textarea className="textarea" value={newTask.description} onChange={(e) => setNewTask({ ...newTask, description: e.target.value })} />
          </div>
          <div className="field-pair">
            <div className="field">
              <label>Сотрудник (исполнитель)</label>
              <select className="select" value={newTask.assignee_user_id} onChange={(e) => setNewTask({ ...newTask, assignee_user_id: e.target.value, assignee_role_id: "" })}>
                <option value="">По умолчанию — я</option>
                {users.map((u) => <option key={u.user_id} value={u.user_id}>{u.full_name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Или на авторскую роль</label>
              <select className="select" value={newTask.assignee_role_id} onChange={(e) => setNewTask({ ...newTask, assignee_role_id: e.target.value, assignee_user_id: "" })}>
                <option value="">Не выбрана</option>
                {roles.map((r) => <option key={r.role_id} value={r.role_id}>{r.name}</option>)}
              </select>
            </div>
          </div>
          <div className="field-pair">
            <div className="field">
              <label>Сделка</label>
              <select className="select" value={newTask.deal_id} onChange={(e) => setNewTask({ ...newTask, deal_id: e.target.value })}>
                <option value="">Без сделки</option>
                {deals.map((d) => <option key={d.deal_id} value={d.deal_id}>{d.title}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Общая доска</label>
              <select className="select" value={newTask.board_id} onChange={(e) => setNewTask({ ...newTask, board_id: e.target.value })}>
                <option value="">Личная / без доски</option>
                {boards.map((b) => <option key={b.board_id} value={b.board_id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div className="field-pair">
            <div className="field">
              <label>Приоритет</label>
              <select className="select" value={newTask.priority} onChange={(e) => setNewTask({ ...newTask, priority: e.target.value })}>
                <option>Низкий</option>
                <option>Средний</option>
                <option>Срочно</option>
              </select>
            </div>
            <div className="field">
              <label>Дедлайн</label>
              <input type="date" className="input" value={newTask.deadline_at} onChange={(e) => setNewTask({ ...newTask, deadline_at: e.target.value })} />
            </div>
          </div>
          <div>
            <button className="btn btn-primary">Создать задачу</button>
          </div>
        </form>
      </div>
    );
  }

  if (mode === "boards" && !selectedBoard) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Общие задачи</h1>
            <p className="page-sub">Доски команд, отделов и компании с настройкой участников</p>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => setOpenBoardModal(true)}>+ Новая доска</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 14 }}>
          {boards.map((b) => (
            <div key={b.board_id} className="panel panel-pad" style={{ cursor: "pointer" }} onClick={() => setSelectedBoard(b)}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>{b.name}</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{b.description || "Открыть доску задач"}</div>
            </div>
          ))}
          {boards.length === 0 && <div className="panel panel-pad muted">Досок пока нет</div>}
        </div>

        {openBoardModal && (
          <Modal title="Новая доска задач" width={420} onClose={() => setOpenBoardModal(false)}>
            <form onSubmit={handleCreateBoard} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="field">
                <label>Название доски *</label>
                <input className="input" value={newBoardName} onChange={(e) => setNewBoardName(e.target.value)} required />
              </div>
              <button className="btn btn-primary">Создать</button>
            </form>
          </Modal>
        )}
      </div>
    );
  }

  if (mode === "boards" && selectedBoard) {
    const cols = (selectedBoard.columns || []).map((c) => ({ ...c, id: c.column_id }));
    const byCol = {};
    cols.forEach((c) => { byCol[c.id] = []; });
    tasks.forEach((t) => {
      const target = t.column_id && byCol[t.column_id] ? t.column_id : cols[0]?.id;
      if (target) byCol[target].push(t);
    });

    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">{selectedBoard.name}</h1>
          </div>
          <button className="btn btn-sm" onClick={() => setSelectedBoard(null)}>← Все доски</button>
        </div>
        <KanbanBoard
          columns={cols}
          itemsByColumn={byCol}
          getItemId={(t) => t.task_id}
          onMove={async (task, colId) => {
            await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body: { column_id: colId } });
            loadData();
          }}
          renderCard={(t) => (
            <div className="kanban-card" onClick={() => openTaskModal(t)}>
              <div className="kanban-card-title">{t.title}</div>
              <div className="kanban-card-meta">
                <span className="badge">{t.priority}</span>
                {t.deadline_at && <span className="badge">{formatDay(t.deadline_at)}</span>}
              </div>
            </div>
          )}
        />
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Мои задачи</h1>
          <p className="page-sub">Личные задачи и доступные задачи для ваших ролей</p>
        </div>
        <div className="tabs-row">
          <button className={`tab-pill ${scope === "my" ? "active" : ""}`} onClick={() => setScope("my")}>Мои</button>
          <button className={`tab-pill ${scope === "role" ? "active" : ""}`} onClick={() => setScope("role")}>Задачи роли</button>
          <button className={`tab-pill ${scope === "created" ? "active" : ""}`} onClick={() => setScope("created")}>Порученные</button>
          <button className="btn btn-primary btn-sm" onClick={() => onNavigate("tasks-new")}>+ Задача</button>
        </div>
      </div>

      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Задача</th>
              <th>Приоритет</th>
              <th>Статус</th>
              <th>Дедлайн</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.task_id} style={{ cursor: "pointer" }} onClick={() => openTaskModal(t)}>
                <td style={{ fontWeight: 600 }}>{t.title}</td>
                <td><span className="badge">{t.priority}</span></td>
                <td><span className="badge badge-info">{t.status}</span></td>
                <td>
                  {t.deadline_at ? (
                    <span className={`badge ${isOverdue(t.deadline_at, t.status === "done") ? "badge-danger" : ""}`}>
                      {formatDay(t.deadline_at)}
                    </span>
                  ) : "—"}
                </td>
                <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                  {t.assignee_role_id && !t.taken_by_user_id && (
                    <button className="btn btn-primary btn-sm" onClick={() => handleClaim(t.task_id)}>
                      Взять в работу
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {tasks.length === 0 && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: 32 }}>Задач пока нет</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {activeTask && (
        <Modal title={activeTask.title} width={600} onClose={() => setActiveTask(null)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {activeTask.description && <p>{activeTask.description}</p>}
            <div style={{ fontSize: 13 }} className="muted">Статус: {activeTask.status} · Приоритет: {activeTask.priority}</div>
            <hr className="divider" />
            <div style={{ fontWeight: 600 }}>Чат задачи</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflowY: "auto" }}>
              {chatMessages.map((m) => (
                <div key={m.message_id} className="panel" style={{ padding: "8px 12px" }}>
                  <div style={{ fontSize: 12, fontWeight: 600 }}>{m.author_name} <span className="muted">{formatDateTime(m.created_at)}</span></div>
                  <div>{m.body}</div>
                </div>
              ))}
              {chatMessages.length === 0 && <div className="muted">Сообщений пока нет</div>}
            </div>
            <form className="inline-form" onSubmit={sendTaskMessage}>
              <input className="input" placeholder="Сообщение в чат задачи..." value={chatInput} onChange={(e) => setChatInput(e.target.value)} />
              <button className="btn btn-primary">Отправить</button>
            </form>
          </div>
        </Modal>
      )}
    </div>
  );
}
