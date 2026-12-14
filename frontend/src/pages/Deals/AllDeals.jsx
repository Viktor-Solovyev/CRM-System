import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";

export default function AllDeals({ onOpenDeal, revision, filters, onFiltersChange }) {
  const status = filters.get("status") ?? "open";
  const overdueOnly = filters.get("overdue") === "true";
  const q = filters.get("q") || "";

  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (overdueOnly) params.set("overdue", "true");
  if (q.trim()) params.set("q", q.trim());
  const deals = usePagedCollection(`/api/deals?${params}`, revision);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Все сделки</h1>
          <p className="page-sub">Контроль дедлайнов и статусов по всем воронкам</p>
        </div>
        <div className="inline-form" style={{ alignItems: "center" }}>
          <input className="input input-sm" aria-label="Поиск сделок" placeholder="Поиск по названию..." value={q} onChange={(e) => onFiltersChange({ q: e.target.value })} />
          <select className="select select-sm" aria-label="Статус сделки" style={{ width: 150 }} value={status} onChange={(e) => onFiltersChange({ status: e.target.value })}>
            <option value="all">Все статусы</option>
            <option value="open">В работе</option>
            <option value="won">Успешно</option>
            <option value="lost">Отказ</option>
          </select>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={overdueOnly} onChange={(e) => onFiltersChange({ overdue: e.target.checked ? "true" : "" })} />
            Просроченные
          </label>
        </div>
      </div>

      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Сделка</th>
              <th>Воронка</th>
              <th>Стадия</th>
              <th>Сумма</th>
              <th>Дедлайн</th>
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
                  <td><span className="badge">{d.stage_name}</span></td>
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
      </div>
      <Pagination collection={deals} />
    </div>
  );
}
