import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";
import { toast } from "../../utils/toast";

export default function AllDeals() {
  const [deals, setDeals] = useState([]);
  const [status, setStatus] = useState("open");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (overdueOnly) params.set("overdue", "true");
      if (q.trim()) params.set("q", q.trim());
      const res = await api(`/api/deals?${params.toString()}`);
      setDeals(res.items || []);
    } catch (err) {
      toast(err.message, "error");
    }
  }, [status, overdueOnly, q]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Все сделки</h1>
          <p className="page-sub">Контроль дедлайнов и статусов по всем воронкам</p>
        </div>
        <div className="inline-form" style={{ alignItems: "center" }}>
          <input className="input input-sm" placeholder="Поиск по названию..." value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="select select-sm" style={{ width: 150 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Все статусы</option>
            <option value="open">В работе</option>
            <option value="won">Успешно</option>
            <option value="lost">Отказ</option>
          </select>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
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
            {deals.map((d) => {
              const overdue = isOverdue(d.deadline_at, Boolean(d.closed_at));
              return (
                <tr key={d.deal_id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{d.title}</div>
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
            {deals.length === 0 && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: 32 }}>
                  Сделки не найдены
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
