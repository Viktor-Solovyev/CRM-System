import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import DealCard from "../../components/DealCard/DealCard";
import KanbanBoard from "../../components/KanbanBoard/KanbanBoard";
import Modal from "../../components/Modal/Modal";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDateTime, formatDay, formatMoney, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";

const OPTIONAL_FIELDS = [
  { key: "subject", label: "Предмет сделки" },
  { key: "amount", label: "Сумма" },
  { key: "deadline_at", label: "Дедлайн" },
  { key: "company_id", label: "Организация" },
  { key: "contract_url", label: "Ссылка на договор" },
];

export default function DealsBoard({ pipelines, selectedPipelineId, onSelectPipeline, onPipelinesChanged }) {
  const [viewMode, setViewMode] = useState("kanban");
  const [deals, setDeals] = useState([]);
  const [users, setUsers] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [visibleFields, setVisibleFields] = useState(["subject", "amount", "deadline_at", "company_id", "contract_url"]);

  const [openCreate, setOpenCreate] = useState(false);
  const [createStageId, setCreateStageId] = useState("");
  const [createForm, setCreateForm] = useState({
    title: "",
    subject: "",
    amount: "0",
    company_id: "",
    primary_contact_id: "",
    deadline_at: "",
    contract_url: "",
  });
  const [duplicates, setDuplicates] = useState([]);

  const [activeDeal, setActiveDeal] = useState(null);
  const [dealTab, setDealTab] = useState("details");
  const [activities, setActivities] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [openNewPipeline, setOpenNewPipeline] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState("");

  const activePipeline = useMemo(
    () => pipelines.find((p) => p.pipeline_id === selectedPipelineId) || pipelines[0] || null,
    [pipelines, selectedPipelineId],
  );

  const usersById = useMemo(
    () => Object.fromEntries(users.map((u) => [u.user_id, u.full_name])),
    [users],
  );
  const companiesById = useMemo(
    () => Object.fromEntries(companies.map((c) => [c.company_id, c.name])),
    [companies],
  );

  const loadBoardData = useCallback(async () => {
    if (!activePipeline) return;
    try {
      const [dealsRes, usersRes, compRes, contRes, prefRes] = await Promise.all([
        api(`/api/deals?pipeline_id=${encodeURIComponent(activePipeline.pipeline_id)}`),
        api("/api/users"),
        api("/api/companies"),
        api("/api/contacts"),
        api("/api/deals/preferences/fields").catch(() => ({ visible_fields: ["subject", "amount", "deadline_at", "company_id", "contract_url"] })),
      ]);
      setDeals(dealsRes.items || []);
      setUsers(usersRes.items || []);
      setCompanies(compRes.items || []);
      setContacts(contRes.items || []);
      setVisibleFields(prefRes.visible_fields || []);
    } catch (err) {
      toast(err.message, "error");
    }
  }, [activePipeline]);

  useEffect(() => {
    loadBoardData();
  }, [loadBoardData]);

  const wsRooms = useMemo(() => {
    const rooms = [];
    if (activePipeline) rooms.push(`pipeline:${activePipeline.pipeline_id}`);
    if (activeDeal) rooms.push(`deal:${activeDeal.deal_id}`);
    return rooms;
  }, [activePipeline, activeDeal]);

  useWebSocket(Boolean(activePipeline), wsRooms, (msg) => {
    if (msg.type === "deal_event") {
      loadBoardData();
    } else if (msg.type === "chat_message" && activeDeal && msg.entity_id === activeDeal.deal_id) {
      setChatMessages((prev) => [...prev, msg.message]);
    } else if (msg.type === "activity" && activeDeal && msg.event?.entity_id === activeDeal.deal_id) {
      api(`/api/activities?entity_type=deal&entity_id=${activeDeal.deal_id}`)
        .then((res) => setActivities(res.items || []))
        .catch(() => {});
    }
  });

  const openDealDetails = async (deal) => {
    setActiveDeal(deal);
    setDealTab("details");
    try {
      const [actRes, chatRes] = await Promise.all([
        api(`/api/activities?entity_type=deal&entity_id=${deal.deal_id}`),
        api(`/api/chats/deal/${deal.deal_id}/messages`),
      ]);
      setActivities(actRes.items || []);
      setChatMessages(chatRes.items || []);
    } catch {
      /* ignore */
    }
  };

  const columns = useMemo(
    () => (activePipeline?.stages || []).map((s) => ({ ...s, id: s.stage_id })),
    [activePipeline],
  );

  const itemsByColumn = useMemo(() => {
    const grouped = {};
    columns.forEach((c) => {
      grouped[c.id] = [];
    });
    deals.forEach((d) => {
      if (grouped[d.stage_id]) grouped[d.stage_id].push(d);
    });
    return grouped;
  }, [columns, deals]);

  const handleMove = async (deal, targetStageId, targetItems) => {
    const prevDeals = deals;
    const lastOrder = targetItems.length ? targetItems[targetItems.length - 1].sort_order : null;
    setDeals((curr) =>
      curr.map((d) => (d.deal_id === deal.deal_id ? { ...d, stage_id: targetStageId } : d)),
    );
    try {
      const updated = await api(`/api/deals/${deal.deal_id}/move`, {
        method: "PATCH",
        body: { stage_id: targetStageId, prev_sort_order: lastOrder, next_sort_order: null },
      });
      setDeals((curr) => curr.map((d) => (d.deal_id === deal.deal_id ? updated : d)));
    } catch (err) {
      setDeals(prevDeals);
      toast(err.message, "error");
    }
  };

  const checkDuplicates = async () => {
    if (!createForm.title.trim()) return;
    try {
      const res = await api("/api/deals/check-duplicates", {
        method: "POST",
        body: { title: createForm.title },
      });
      setDuplicates(res.duplicates || []);
    } catch {
      /* ignore */
    }
  };

  const handleCreateDeal = async (e) => {
    e.preventDefault();
    try {
      await api("/api/deals", {
        method: "POST",
        body: {
          title: createForm.title,
          subject: createForm.subject,
          amount: Number(createForm.amount || 0),
          pipeline_id: activePipeline?.pipeline_id,
          stage_id: createStageId || undefined,
          company_id: createForm.company_id || null,
          primary_contact_id: createForm.primary_contact_id || null,
          deadline_at: createForm.deadline_at ? new Date(createForm.deadline_at).toISOString() : null,
          contract_url: createForm.contract_url,
        },
      });
      toast("Сделка создана");
      setOpenCreate(false);
      setCreateForm({ title: "", subject: "", amount: "0", company_id: "", primary_contact_id: "", deadline_at: "", contract_url: "" });
      setDuplicates([]);
      loadBoardData();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const toggleFieldVisibility = async (fieldKey) => {
    const next = visibleFields.includes(fieldKey)
      ? visibleFields.filter((f) => f !== fieldKey)
      : [...visibleFields, fieldKey];
    setVisibleFields(next);
    try {
      await api("/api/deals/preferences/fields", { method: "PUT", body: { visible_fields: next } });
    } catch {
      /* ignore */
    }
  };

  const sendDealMessage = async (e) => {
    e.preventDefault();
    if (!chatInput.trim() || !activeDeal) return;
    try {
      const msg = await api(`/api/chats/deal/${activeDeal.deal_id}/messages`, {
        method: "POST",
        body: { body: chatInput.trim(), mention_user_ids: [] },
      });
      setChatMessages((prev) => [...prev, msg]);
      setChatInput("");
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleCreatePipeline = async (e) => {
    e.preventDefault();
    try {
      const created = await api("/api/pipelines", {
        method: "POST",
        body: { name: newPipelineName.trim(), middle_stages: [{ name: "В работе", color: "#2cb98a" }] },
      });
      toast("Воронка создана");
      setOpenNewPipeline(false);
      setNewPipelineName("");
      await onPipelinesChanged();
      onSelectPipeline(created.pipeline_id);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{activePipeline?.name || "Воронки сделок"}</h1>
          <p className="page-sub">Лиды открываются на начальной стадии оформления</p>
        </div>

        <div className="inline-form" style={{ alignItems: "center" }}>
          <select
            className="select select-sm"
            style={{ width: 200 }}
            value={activePipeline?.pipeline_id || ""}
            onChange={(e) => onSelectPipeline(e.target.value)}
          >
            {pipelines.map((p) => (
              <option key={p.pipeline_id} value={p.pipeline_id}>{p.name}</option>
            ))}
          </select>

          <div className="tabs-row">
            <button className={`tab-pill ${viewMode === "kanban" ? "active" : ""}`} onClick={() => setViewMode("kanban")}>
              Канбан
            </button>
            <button className={`tab-pill ${viewMode === "list" ? "active" : ""}`} onClick={() => setViewMode("list")}>
              Список
            </button>
          </div>

          <button className="btn btn-sm" onClick={() => setOpenNewPipeline(true)}>+ Воронка</button>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setCreateStageId("");
              setOpenCreate(true);
            }}
          >
            + Сделка
          </button>
        </div>
      </div>

      {viewMode === "kanban" ? (
        <KanbanBoard
          columns={columns}
          itemsByColumn={itemsByColumn}
          getItemId={(d) => d.deal_id}
          onMove={handleMove}
          onCreateInColumn={(stageId) => {
            setCreateStageId(stageId);
            setOpenCreate(true);
          }}
          createLabel="+ Добавить сделку"
          renderColumnMeta={(_col, items) => {
            const total = items.reduce((acc, item) => acc + Number(item.amount || 0), 0);
            return formatMoney(total, "RUB");
          }}
          renderCard={(deal) => (
            <DealCard
              deal={deal}
              ownerName={usersById[deal.owner_id]}
              companyName={companiesById[deal.company_id]}
              onOpen={openDealDetails}
            />
          )}
        />
      ) : (
        <div className="panel" style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Сделка</th>
                <th>Стадия</th>
                <th>Сумма</th>
                <th>Дедлайн</th>
                <th>Ответственный</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => (
                <tr key={d.deal_id} style={{ cursor: "pointer" }} onClick={() => openDealDetails(d)}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{d.title}</div>
                    {d.subject && <div className="muted" style={{ fontSize: 12 }}>{d.subject}</div>}
                  </td>
                  <td><span className="badge">{d.stage_name}</span></td>
                  <td className="mono">{formatMoney(d.amount, d.currency)}</td>
                  <td>
                    {d.deadline_at ? (
                      <span className={`badge ${isOverdue(d.deadline_at, Boolean(d.closed_at)) ? "badge-danger" : ""}`}>
                        {formatDay(d.deadline_at)}
                      </span>
                    ) : "—"}
                  </td>
                  <td>{usersById[d.owner_id] || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {openCreate && (
        <Modal title="Новая сделка" onClose={() => setOpenCreate(false)}>
          <form onSubmit={handleCreateDeal} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {duplicates.length > 0 && (
              <div className="notice notice-warning">
                Похожие сделки уже есть: {duplicates.map((d) => d.title).join(", ")}.
              </div>
            )}
            <div className="field">
              <label>Название сделки *</label>
              <input className="input" value={createForm.title} onBlur={checkDuplicates} onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} required />
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Предмет сделки (товар / услуга)</label>
                <input className="input" value={createForm.subject} onChange={(e) => setCreateForm({ ...createForm, subject: e.target.value })} />
              </div>
              <div className="field">
                <label>Сумма (RUB)</label>
                <input type="number" min="0" className="input" value={createForm.amount} onChange={(e) => setCreateForm({ ...createForm, amount: e.target.value })} />
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Организация</label>
                <select className="select" value={createForm.company_id} onChange={(e) => setCreateForm({ ...createForm, company_id: e.target.value })}>
                  <option value="">Не выбрана</option>
                  {companies.map((c) => <option key={c.company_id} value={c.company_id}>{c.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Основной клиент</label>
                <select className="select" value={createForm.primary_contact_id} onChange={(e) => setCreateForm({ ...createForm, primary_contact_id: e.target.value })}>
                  <option value="">Не выбран</option>
                  {contacts.map((c) => <option key={c.contact_id} value={c.contact_id}>{`${c.first_name} ${c.last_name}`.trim()}</option>)}
                </select>
              </div>
            </div>
            <div className="field-pair">
              <div className="field">
                <label>Дедлайн</label>
                <input type="date" className="input" value={createForm.deadline_at} onChange={(e) => setCreateForm({ ...createForm, deadline_at: e.target.value })} />
              </div>
              <div className="field">
                <label>Ссылка на договор</label>
                <input className="input" placeholder="https://..." value={createForm.contract_url} onChange={(e) => setCreateForm({ ...createForm, contract_url: e.target.value })} />
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
              <button type="button" className="btn" onClick={() => setOpenCreate(false)}>Отмена</button>
              <button type="submit" className="btn btn-primary">Создать</button>
            </div>
          </form>
        </Modal>
      )}

      {activeDeal && (
        <Modal title={activeDeal.title} width={680} onClose={() => setActiveDeal(null)}>
          <div className="tabs-row" style={{ marginBottom: 16 }}>
            <button className={`tab-pill ${dealTab === "details" ? "active" : ""}`} onClick={() => setDealTab("details")}>Карточка</button>
            <button className={`tab-pill ${dealTab === "history" ? "active" : ""}`} onClick={() => setDealTab("history")}>История ({activities.length})</button>
            <button className={`tab-pill ${dealTab === "chat" ? "active" : ""}`} onClick={() => setDealTab("chat")}>Чат ({chatMessages.length})</button>
            <button className={`tab-pill ${dealTab === "fields" ? "active" : ""}`} onClick={() => setDealTab("fields")}>Поля</button>
          </div>

          {dealTab === "details" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div><span className="muted">Стадия:</span> <span className="badge badge-accent">{activeDeal.stage_name}</span></div>
              <div><span className="muted">Ответственный:</span> {usersById[activeDeal.owner_id] || "—"}</div>
              {visibleFields.includes("subject") && <div><span className="muted">Предмет сделки:</span> {activeDeal.subject || "—"}</div>}
              {visibleFields.includes("amount") && <div><span className="muted">Сумма:</span> <span className="mono">{formatMoney(activeDeal.amount, activeDeal.currency)}</span></div>}
              {visibleFields.includes("company_id") && <div><span className="muted">Организация:</span> {companiesById[activeDeal.company_id] || "—"}</div>}
              {visibleFields.includes("deadline_at") && <div><span className="muted">Дедлайн:</span> {activeDeal.deadline_at ? formatDay(activeDeal.deadline_at) : "—"}</div>}
              {visibleFields.includes("contract_url") && <div><span className="muted">Договор:</span> {activeDeal.contract_url || "—"}</div>}
            </div>
          )}

          {dealTab === "history" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {activities.map((a) => (
                <div key={a.activity_id} className="panel" style={{ padding: "10px 12px", fontSize: 13 }}>
                  <div><b>{a.payload?.actor_name || "Система"}</b> — {a.event_type}</div>
                  {a.payload?.to_stage_name && <div className="muted">{a.payload.from_stage_name} → {a.payload.to_stage_name}</div>}
                  <div className="muted" style={{ fontSize: 11.5 }}>{formatDateTime(a.created_at)}</div>
                </div>
              ))}
              {activities.length === 0 && <div className="muted">Записей истории пока нет</div>}
            </div>
          )}

          {dealTab === "chat" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 280, overflowY: "auto" }}>
                {chatMessages.map((m) => (
                  <div key={m.message_id} className="panel" style={{ padding: "8px 12px" }}>
                    <div style={{ fontSize: 12, fontWeight: 600 }}>{m.author_name} <span className="muted" style={{ fontWeight: 400 }}>{formatDateTime(m.created_at)}</span></div>
                    <div style={{ marginTop: 4 }}>{m.body}</div>
                  </div>
                ))}
                {chatMessages.length === 0 && <div className="muted">Сообщений по сделке пока нет</div>}
              </div>
              <form className="inline-form" onSubmit={sendDealMessage}>
                <input className="input" placeholder="Написать сообщение в чат сделки..." value={chatInput} onChange={(e) => setChatInput(e.target.value)} />
                <button className="btn btn-primary">Отправить</button>
              </form>
            </div>
          )}

          {dealTab === "fields" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="muted" style={{ fontSize: 13 }}>Выберите дополнительные поля для отображения в карточке:</div>
              {OPTIONAL_FIELDS.map((f) => (
                <label key={f.key} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input type="checkbox" checked={visibleFields.includes(f.key)} onChange={() => toggleFieldVisibility(f.key)} />
                  {f.label}
                </label>
              ))}
            </div>
          )}
        </Modal>
      )}

      {openNewPipeline && (
        <Modal title="Новая воронка" width={420} onClose={() => setOpenNewPipeline(false)}>
          <form onSubmit={handleCreatePipeline} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="field">
              <label>Название воронки *</label>
              <input className="input" value={newPipelineName} onChange={(e) => setNewPipelineName(e.target.value)} required />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={() => setOpenNewPipeline(false)}>Отмена</button>
              <button type="submit" className="btn btn-primary">Создать</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
