import { useState } from "react";
import { can } from "../../api/client";
import DealCard from "../../components/DealCard/DealCard";
import { EmployeeLink } from "../Profile/EmployeeCard";
import KanbanBoard from "../../components/KanbanBoard/KanbanBoard";
import Modal from "../../components/Modal/Modal";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import SortableHeader from "../../components/SortableHeader/SortableHeader";
import { useApiResource } from "../../hooks/useApiResource";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";
import DealForm from "./DealForm";
import { canCreateDeal, canEditDeal, moveDeal } from "./dealApi";

import PipelineSettings, { NewPipeline } from "./PipelineSettings";

const LIST_COLUMNS = [
  ["title", "Сделка"], ["stage", "Стадия"], ["amount", "Сумма"],
  ["deadline", "Дедлайн"], ["owner", "Ответственный"],
];

function columnAmounts(items) {
  const byCurrency = new Map();
  for (const item of items) {
    const currency = item.currency || "RUB";
    const cents = Math.round(Number(item.amount || 0) * 100);
    byCurrency.set(currency, (byCurrency.get(currency) || 0) + cents);
  }
  return [...byCurrency].map(([currency, cents]) => formatMoney(cents / 100, currency)).join(" · ");
}

export default function DealsBoard({
  pipelines, selectedPipelineId, onSelectPipeline, onPipelinesChanged, onOpenDeal, revision,
  currentUser, viewMode, onViewModeChange,
}) {
  const [create, setCreate] = useState(null);
  const [openNewPipeline, setOpenNewPipeline] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [sort, setSort] = useState(null);
  const activePipeline = pipelines.find((item) => item.pipeline_id === selectedPipelineId) || pipelines[0];
  const pipelineId = activePipeline?.pipeline_id;
  const canCreate = canCreateDeal(currentUser);
  const canManage = can(currentUser, "pipelines.work");
  const orgScope = useApiResource("/api/org/scope").data;
  const dealParams = new URLSearchParams({ pipeline_id: pipelineId || "" });
  if (viewMode === "list" && sort) {
    dealParams.set("sort_by", sort.column);
    dealParams.set("sort_dir", sort.direction);
  }
  const deals = usePagedCollection(pipelineId ? `/api/deals?${dealParams}` : null, revision);
  const users = useApiResource(pipelineId ? "/api/users" : null).data?.items || [];
  const companies = useApiResource(pipelineId && can(currentUser, "contacts.view") ? "/api/companies?limit=100" : null).data?.items || [];
  const change = useSubmit();
  const columns = (activePipeline?.stages || []).map((stage) => ({ ...stage, id: stage.stage_id }));
  const byColumn = Object.fromEntries(columns.map((column) => [column.id, []]));
  const owners = Object.fromEntries(users.map((user) => [user.user_id, user]));
  const companyNames = Object.fromEntries(companies.map((company) => [company.company_id, company.name]));

  for (const item of deals.items) byColumn[item.stage_id]?.push(item);
  useWebSocket(Boolean(pipelineId), pipelineId ? [`pipeline:${pipelineId}`] : [], (event) => {
    if (event.type === "deal_event") deals.reload();
  }, deals.reload);

  function handleMove(deal, stageId) {
    change.submit(async () => {
      try {
        await moveDeal(deal, stageId);
      } finally {
        deals.reload();
      }
    });
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{activePipeline?.name || "Воронки сделок"}</h1>
          <p className="page-sub">Лиды открываются на начальной стадии оформления</p>
        </div>
        <div className="inline-form deal-toolbar">
          {pipelineId && <select className="select select-sm" aria-label="Воронка" value={pipelineId}
            onChange={(event) => onSelectPipeline(event.target.value)}>
            {pipelines.map((pipeline) => <option key={pipeline.pipeline_id} value={pipeline.pipeline_id}>{pipeline.name}</option>)}
          </select>}
          {pipelineId && <div className="tabs-row">
            {[["kanban", "Канбан"], ["list", "Список"]].map(([mode, label]) => (
              <button key={mode} className={`tab-pill ${viewMode === mode ? "active" : ""}`} aria-pressed={viewMode === mode}
                onClick={() => onViewModeChange(mode)}>{label}</button>
            ))}
          </div>}
          {canManage && pipelineId && <button className="btn btn-sm" onClick={() => setShowSettings(true)}>Стадии</button>}
          {canManage && <button className="btn btn-sm" onClick={() => setOpenNewPipeline(true)}>+ Воронка</button>}
          {canCreate && pipelineId && <button className="btn btn-primary btn-sm" onClick={() => setCreate({ pipelineId })}>+ Сделка</button>}
        </div>
      </div>
      {change.error && <p className="notice notice-error" role="alert">{change.error}</p>}
      <RequestState request={deals} empty={!pipelineId ? "Нет доступных воронок" : ""} />
      {pipelineId && !deals.error && (viewMode === "kanban" ? (
        <KanbanBoard
          columns={columns}
          itemsByColumn={byColumn}
          getItemId={(item) => item.deal_id}
          onMove={canCreate && !change.pending ? handleMove : undefined}
          canMoveItem={(deal) => canEditDeal(currentUser, deal, orgScope)}
          onCreateInColumn={canCreate ? (stageId) => setCreate({ pipelineId, stageId }) : undefined}
          createLabel="+ Добавить сделку"
          renderColumnMeta={(_column, items) => {
            const total = columnAmounts(items);
            return total && ((deals.offset || deals.hasMore) ? `На странице · ${total}` : total);
          }}
          renderCard={(deal) => (
            <DealCard deal={deal} owner={owners[deal.owner_id]} companyName={companyNames[deal.company_id]} onOpen={onOpenDeal} />
          )}
        />
      ) : (
        <div className="panel app-table">
          <table className="data-table">
            <thead>
              <tr>
                {LIST_COLUMNS.map(([key, label]) => (
                  <SortableHeader key={key} column={key} sortBy={sort?.column} direction={sort?.direction}
                    onSort={(column, direction) => setSort({ column, direction })}>
                    {label}
                  </SortableHeader>
                ))}
              </tr>
            </thead>
            <tbody>
              {deals.items.map((item) => (
                <tr key={item.deal_id}>
                  <td>
                    <button className="link-btn row-title" onClick={() => onOpenDeal(item)}>{item.title}</button>
                    {item.subject && <div className="muted">{item.subject}</div>}
                  </td>
                  <td>{item.stage_name}</td>
                  <td className="mono">{formatMoney(item.amount, item.currency)}</td>
                  <td>{item.deadline_at ? <span className={`badge ${isOverdue(item.deadline_at, Boolean(item.closed_at)) ? "badge-danger" : ""}`}>{formatDay(item.deadline_at)}</span> : "—"}</td>
                  <td>{owners[item.owner_id] ? <EmployeeLink user={owners[item.owner_id]} variant="name" /> : "—"}</td>
                </tr>
              ))}
              {!deals.loading && deals.items.length === 0 && <tr><td colSpan={5} className="muted">Сделок пока нет</td></tr>}
            </tbody>
          </table>
        </div>
      ))}
      <Pagination collection={deals} />
      {create && <Modal title="Новая сделка" onClose={() => setCreate(null)}>
        <DealForm currentUser={currentUser} {...create} onCancel={() => setCreate(null)} onSaved={() => {
          setCreate(null);
          deals.reload();
        }} />
      </Modal>}
      {showSettings && activePipeline && <PipelineSettings key={pipelineId} pipeline={activePipeline}
        onClose={() => setShowSettings(false)} onChanged={onPipelinesChanged} />}
      {openNewPipeline && <NewPipeline onClose={() => setOpenNewPipeline(false)} onCreated={(pipeline) => {
        toast("Воронка создана");
        onPipelinesChanged();
        onSelectPipeline(pipeline.pipeline_id);
      }} />}
    </div>
  );
}
