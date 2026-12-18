import Icon from "../Icon/Icon";
import "./CollectionView.css";

const VIEWS = [
  ["table", "list", "Таблица"],
  ["cards", "grid", "Карточки"],
];

export function CollectionViewSwitch({ view, onChange }) {
  return (
    <div className="collection-view-switch" role="group" aria-label="Вид списка">
      {VIEWS.map(([value, icon, label]) => (
        <button key={value} type="button" className="tab-pill" aria-pressed={view === value} onClick={() => onChange(value)}>
          <Icon name={icon} size={15} />
          {label}
        </button>
      ))}
    </div>
  );
}

export function CollectionCard({ title, summary, leading, onOpen, children }) {
  return (
    <li className="panel collection-card">
      <div className="collection-card-heading">
        {leading && <span aria-hidden="true">{leading}</span>}
        <div className="collection-card-identification">
          <h2 className="collection-card-title">
            <button type="button" onClick={onOpen}>{title}</button>
          </h2>
          {summary && <p className="collection-card-summary">{summary}</p>}
        </div>
        <Icon name="chevronRight" size={16} className="collection-card-chevron" />
      </div>
      {children}
    </li>
  );
}
