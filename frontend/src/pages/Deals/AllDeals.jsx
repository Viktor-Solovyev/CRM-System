import { useState } from "react";
import { CollectionCard, CollectionViewSwitch } from "../../components/CollectionView/CollectionView";
import Icon from "../../components/Icon/Icon";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import SearchInput from "../../components/SearchInput/SearchInput";
import SortableHeader from "../../components/SortableHeader/SortableHeader";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";
import DealFilters, { EMPTY_DEAL_FILTERS } from "./DealFilters";
import "./AllDeals.css";

const COLUMNS = [
  ["title", "Сделка"],
  ["pipeline", "Воронка"],
  ["stage", "Стадия"],
  ["amount", "Сумма"],
  ["deadline", "Дедлайн"],
];
const SEARCH_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function DealCards({ deals, onOpenDeal }) {
  if (!deals.items.length || deals.error) {
    return <div className="panel panel-pad"><RequestState request={deals} empty="Сделки не найдены" /></div>;
  }

  return (
    <ul className="collection-cards" role="list" aria-label="Карточки сделок">
      {deals.items.map((deal) => {
        const overdue = isOverdue(deal.deadline_at, Boolean(deal.closed_at));
        return (
          <CollectionCard key={deal.deal_id} title={deal.title} summary={deal.subject} onOpen={() => onOpenDeal(deal)}>
            <p className="deal-card-amount">{formatMoney(deal.amount, deal.currency)}</p>
            <dl className="collection-card-facts">
              <div><dt>Воронка</dt><dd>{deal.pipeline_name}</dd></div>
              <div><dt>Стадия</dt><dd>{deal.stage_name}</dd></div>
              <div>
                <dt>Дедлайн</dt>
                <dd className={overdue ? "deal-card-overdue" : undefined}>
                  {overdue && "Просрочено · "}
                  {formatDay(deal.deadline_at) || "Без срока"}
                </dd>
              </div>
            </dl>
          </CollectionCard>
        );
      })}
    </ul>
  );
}

function deadlineBoundary(value, nextDay) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return "";
  if (nextDay) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

export default function AllDeals({ onOpenDeal, revision, filters, onFiltersChange }) {
  const [showFilters, setShowFilters] = useState(false);
  const applied = Object.fromEntries(Object.keys(EMPTY_DEAL_FILTERS).map((key) => [key, filters.get(key) || ""]));
  if (applied.status === "all") applied.status = "";
  if (applied.overdue !== "true") applied.overdue = "";
  const activeCount = Object.values(applied).filter(Boolean).length;
  const q = filters.get("q") || "";
  const viewMode = filters.get("view") === "cards" ? "cards" : "table";
  const sortBy = COLUMNS.find(([key]) => key === filters.get("sort_by"))?.[0];
  const direction = filters.get("sort_dir") === "desc" ? "desc" : "asc";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(applied)) {
    const apiValue = key.startsWith("deadline_") ? deadlineBoundary(value, key === "deadline_to") : value;
    if (apiValue) params.set(key, apiValue);
  }
  if (q.trim()) {
    params.set("q", q.trim());
    params.set("search_timezone", SEARCH_TIME_ZONE);
  }
  if (sortBy) {
    params.set("sort_by", sortBy);
    params.set("sort_dir", direction);
  }
  const deals = usePagedCollection(params.size ? `/api/deals?${params}` : "/api/deals", revision);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Сделки</h1>
        </div>
        <div className="collection-toolbar">
          <div className="collection-toolbar-actions">
            <button type="button" className={`btn btn-sm${activeCount ? " deal-filter-active" : ""}`}
              onClick={() => setShowFilters(true)} aria-haspopup="dialog">
              <Icon name="filter" size={15} />
              Фильтры
              {activeCount > 0 && <span className="badge badge-accent">{activeCount}</span>}
            </button>
            {viewMode === "cards" && (
              <select className="select select-sm deal-card-sort" aria-label="Сортировка сделок"
                value={sortBy ? `${sortBy}:${direction}` : ""} onChange={(event) => {
                  const [sort_by, sort_dir] = event.target.value.split(":");
                  onFiltersChange({ sort_by, sort_dir }, { replace: false });
                }}>
                <option value="">Порядок по умолчанию</option>
                {COLUMNS.map(([key, label]) => {
                  const isText = ["title", "pipeline", "stage"].includes(key);
                  return (
                    <optgroup key={key} label={label}>
                      <option value={`${key}:asc`}>{label} · {isText ? "А–Я" : "по возрастанию"}</option>
                      <option value={`${key}:desc`}>{label} · {isText ? "Я–А" : "по убыванию"}</option>
                    </optgroup>
                  );
                })}
              </select>
            )}
          </div>
          <div className="collection-toolbar-view">
            <SearchInput className="input-sm" aria-label="Поиск сделок" value={q} onChange={(e) => onFiltersChange({ q: e.target.value })} />
            <CollectionViewSwitch view={viewMode} onChange={(mode) => onFiltersChange({ view: mode === "cards" ? mode : "" }, { replace: false })} />
          </div>
        </div>
      </div>

      {viewMode === "cards" ? <DealCards deals={deals} onOpenDeal={onOpenDeal} /> : <div className="panel deal-list-table">
        <table className="data-table">
          <thead>
            <tr>
              {COLUMNS.map(([key, label]) => (
                <SortableHeader key={key} column={key} sortBy={sortBy} direction={direction}
                  onSort={(sort_by, sort_dir) => onFiltersChange({ sort_by, sort_dir }, { replace: false })}>
                  {label}
                </SortableHeader>
              ))}
            </tr>
          </thead>
          <tbody>
            {deals.items.map((d) => {
              const overdue = isOverdue(d.deadline_at, Boolean(d.closed_at));
              return (
                <tr key={d.deal_id}>
                  <td>
                    <button className="link-btn row-title" onClick={() => onOpenDeal(d)}>{d.title}</button>
                    {d.subject && <div className="muted" style={{ fontSize: 12 }}>{d.subject}</div>}
                  </td>
                  <td>{d.pipeline_name}</td>
                  <td>{d.stage_name}</td>
                  <td className="mono">{formatMoney(d.amount, d.currency)}</td>
                  <td>
                    {d.deadline_at ? (
                      <span className={`badge ${overdue ? "badge-danger" : ""}`}>
                        {overdue ? "Просрочено: " : ""}{formatDay(d.deadline_at)}
                      </span>
                    ) : "—"}
                  </td>
                </tr>
              );
            })}
            {(deals.items.length === 0 || deals.error) && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: 32 }}>
                  <RequestState request={deals} empty="Сделки не найдены" />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>}
      <Pagination collection={deals} />
      {showFilters && <DealFilters applied={applied} revision={revision} onClose={() => setShowFilters(false)}
        onApply={(draft) => {
          onFiltersChange(draft, { replace: false });
          setShowFilters(false);
        }} />}
    </div>
  );
}
