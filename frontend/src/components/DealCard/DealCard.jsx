import Avatar from "../Avatar/Avatar";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";

export default function DealCard({ deal, ownerName, companyName, onOpen }) {
  const overdue = isOverdue(deal.deadline_at, Boolean(deal.closed_at));

  return (
    <button type="button" className="kanban-card" onClick={() => onOpen(deal)}>
      <span className="kanban-card-title">{deal.title}</span>
      {deal.subject && <span className="muted card-subject">{deal.subject}</span>}
      {companyName && <span className="muted card-subject">{companyName}</span>}

      <span className="kanban-card-meta">
        <span className="mono" style={{ color: "var(--accent-text)", fontWeight: 600 }}>
          {formatMoney(deal.amount, deal.currency)}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {deal.deadline_at && (
            <span className={`badge ${overdue ? "badge-danger" : ""}`}>
              {formatDay(deal.deadline_at)}
            </span>
          )}
          <Avatar name={ownerName || "?"} size={22} />
        </span>
      </span>
    </button>
  );
}
