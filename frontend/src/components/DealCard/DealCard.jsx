import Avatar from "../Avatar/Avatar";
import { EmployeeLink } from "../../pages/Profile/EmployeeCard";
import { formatDay, formatMoney, isOverdue } from "../../utils/format";

export default function DealCard({ deal, owner, companyName, onOpen }) {
  const overdue = isOverdue(deal.deadline_at, Boolean(deal.closed_at));

  return (
    <div className="kanban-card deal-card">
      <button type="button" className="kanban-card-title deal-card-open" onClick={() => onOpen(deal)}>{deal.title}</button>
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
          {owner ? <EmployeeLink user={owner} variant="avatar" size={22} /> : <Avatar name="?" size={22} />}
        </span>
      </span>
    </div>
  );
}
