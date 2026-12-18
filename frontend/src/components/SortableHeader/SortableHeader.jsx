import Icon from "../Icon/Icon";
import "./SortableHeader.css";

export default function SortableHeader({ column, sortBy, direction, onSort, children }) {
  const selected = column === sortBy;
  const ascending = selected && direction === "asc";
  return (
    <th className="sort-column" scope="col" aria-sort={selected ? (ascending ? "ascending" : "descending") : undefined}>
      <button type="button" className={`sort-column-button${selected ? " is-sorted" : ""}`}
        onClick={() => onSort(column, ascending ? "desc" : "asc")}>
        {children}
        <Icon name={selected ? (ascending ? "arrowUp" : "arrowDown") : "sort"} size={14} />
      </button>
    </th>
  );
}
