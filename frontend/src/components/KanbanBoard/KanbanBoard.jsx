import { useState } from "react";
import "./KanbanBoard.css";

/**
 * Обобщённая канбан-доска (выделена по образцу ProjectBoard из Task-Tracker)
 * Используется и для воронок сделок, и для общих досок задач.
 */
export default function KanbanBoard({
  columns,
  itemsByColumn,
  getItemId,
  renderColumnMeta,
  renderCard,
  onMove,
  canMoveItem,
  onCreateInColumn,
  createLabel = "+ Добавить",
}) {
  const [draggedItem, setDraggedItem] = useState(null);
  const [overColId, setOverColId] = useState(null);

  return (
    <div className="kanban-board">
      {columns.map((col) => {
        const colItems = itemsByColumn[col.id] || [];
        return (
          <section
            key={col.id}
            className={`kanban-col ${overColId === col.id ? "drag-over" : ""}`}
            style={col.color ? { "--stage-color": col.color } : undefined}
            onDragOver={(e) => {
              if (!draggedItem || !onMove) return;
              e.preventDefault();
              if (overColId !== col.id) setOverColId(col.id);
            }}
            onDragLeave={() => setOverColId(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOverColId(null);
              if (draggedItem && draggedItem.colId !== col.id && (!canMoveItem || canMoveItem(draggedItem.item))) {
                onMove?.(draggedItem.item, col.id, colItems);
              }
              setDraggedItem(null);
            }}
          >
            <header className="kanban-col-head">
              <div className="kanban-col-title-row">
                <div className="kanban-col-title">
                  {col.color && <span className="stage-dot" />}
                  <span>{col.name}</span>
                </div>
                <span className="badge">{colItems.length}</span>
              </div>
              {renderColumnMeta && <div className="kanban-col-sub">{renderColumnMeta(col, colItems)}</div>}
            </header>

            <div className="kanban-col-body">
              {colItems.map((item) => {
                const id = getItemId(item);
                const movable = Boolean(onMove && (!canMoveItem || canMoveItem(item)));
                return (
                  <div
                    key={id}
                    draggable={movable}
                    onDragStart={(event) => {
                      if (!movable) {
                        event.preventDefault();
                        return;
                      }
                      event.dataTransfer.setData("text/plain", id);
                      event.dataTransfer.effectAllowed = "move";
                      setDraggedItem({ item, colId: col.id });
                    }}
                    onDragEnd={() => {
                      setDraggedItem(null);
                      setOverColId(null);
                    }}
                  >
                    {renderCard(item)}
                  </div>
                );
              })}
            </div>

            {onCreateInColumn && (
              <div className="kanban-col-foot">
                <button className="btn btn-ghost btn-sm btn-block" onClick={() => onCreateInColumn(col.id)}>
                  {createLabel}
                </button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
