import Avatar from "../Avatar/Avatar";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";

export default function DealCard({ deal, ownerName, companyName, onOpen }) {
  const overdue = isOverdue(deal.deadline_at, Boolean(deal.closed_at));

  return (
    <article className="kanban-card" onClick={() => onOpen(deal)}>
      <div className="kanban-card-title">{deal.title}</div>
      {deal.subject && <div className="muted" style={{ fontSize: 12.5 }}>{deal.subject}</div>}
      {companyName && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{companyName}</div>}

      <div className="kanban-card-meta">
        <span className="mono" style={{ color: "var(--accent-text)", fontWeight: 600 }}>
          {formatMoney(deal.amount, deal.currency)}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {deal.deadline_at && (
            <span className={`badge ${overdue ? "badge-danger" : ""}`}>
              {formatDay(deal.deadline_at)}
            </span>
          )}
          <Avatar name={ownerName || "?"} size={22} />
        </div>
      </div>
    </article>
  );
}
