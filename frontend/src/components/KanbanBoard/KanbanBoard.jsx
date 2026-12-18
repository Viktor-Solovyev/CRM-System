import { useState } from "react";
import Icon from "../Icon/Icon";
import "./KanbanBoard.css";

/**
 * Обобщённая канбан-доска (развита по образцу ProjectBoard из Task-Tracker):
 * поддерживает перетаскивание карточек, перетаскивание/переименование/удаление колонок,
 * inline-добавление задач и слот добавления новой колонки справа.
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
  onQuickCreateInColumn,
  createLabel = "+ Добавить",
  onReorderColumns,
  onRenameColumn,
  onDeleteColumn,
  boardFooter = null,
}) {
  const [draggedCard, setDraggedCard] = useState(null);
  const [draggedColId, setDraggedColId] = useState(null);
  const [overColId, setOverColId] = useState(null);
  const [overReorderColId, setOverReorderColId] = useState(null);
  const [editingColId, setEditingColId] = useState(null);
  const [colTitleDraft, setColTitleDraft] = useState("");
  const [addingInColId, setAddingInColId] = useState(null);
  const [quickTitle, setQuickTitle] = useState("");

  const commitRename = (col) => {
    const clean = colTitleDraft.trim();
    setEditingColId(null);
    if (clean && clean !== col.name) {
      onRenameColumn?.(col.id, clean);
    }
  };

  const commitQuickCreate = async (colId) => {
    const clean = quickTitle.trim();
    if (!clean) return;
    setQuickTitle("");
    setAddingInColId(null);
    await onQuickCreateInColumn?.(colId, clean);
  };

  const moveColumnStep = (colIndex, delta) => {
    if (!onReorderColumns) return;
    const nextIndex = colIndex + delta;
    if (nextIndex < 0 || nextIndex >= columns.length) return;
    const next = columns.map((c) => c.id);
    const [removed] = next.splice(colIndex, 1);
    next.splice(nextIndex, 0, removed);
    onReorderColumns(next);
  };

  const reorderColumnsByDrop = (sourceColId, targetColId) => {
    if (!onReorderColumns || !sourceColId || !targetColId || sourceColId === targetColId) return;
    const next = columns.map((c) => c.id);
    const fromIdx = next.indexOf(sourceColId);
    const toIdx = next.indexOf(targetColId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onReorderColumns(next);
  };

  return (
    <div className="kanban-board">
      {columns.map((col, colIndex) => {
        const colItems = itemsByColumn[col.id] || [];
        const isCardOver = overColId === col.id;
        const isColOver = overReorderColId === col.id && draggedColId !== col.id;

        return (
          <section
            key={col.id}
            className={`kanban-col ${isCardOver ? "drag-over" : ""} ${isColOver ? "col-drag-over" : ""} ${draggedColId === col.id ? "col-dragging" : ""}`}
            style={col.color ? { "--stage-color": col.color } : undefined}
            onDragOver={(e) => {
              if (draggedCard && onMove) {
                e.preventDefault();
                if (overColId !== col.id) setOverColId(col.id);
              } else if (draggedColId && onReorderColumns) {
                e.preventDefault();
                if (overReorderColId !== col.id) setOverReorderColId(col.id);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) {
                if (overColId === col.id) setOverColId(null);
                if (overReorderColId === col.id) setOverReorderColId(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOverColId(null);
              setOverReorderColId(null);
              if (draggedCard && draggedCard.colId !== col.id && (!canMoveItem || canMoveItem(draggedCard.item))) {
                onMove?.(draggedCard.item, col.id, colItems);
              } else if (draggedColId && onReorderColumns) {
                reorderColumnsByDrop(draggedColId, col.id);
              }
              setDraggedCard(null);
              setDraggedColId(null);
            }}
          >
            <header
              className={`kanban-col-head ${onReorderColumns ? "is-reorderable" : ""}`}
              draggable={Boolean(onReorderColumns) && editingColId !== col.id}
              onDragStart={(event) => {
                if (!onReorderColumns || editingColId === col.id) return;
                event.dataTransfer.setData("text/plain", `col:${col.id}`);
                event.dataTransfer.effectAllowed = "move";
                setDraggedColId(col.id);
              }}
              onDragEnd={() => {
                setDraggedColId(null);
                setOverReorderColId(null);
              }}
            >
              <div className="kanban-col-title-row">
                {editingColId === col.id ? (
                  <input
                    className="input kanban-col-rename-input"
                    value={colTitleDraft}
                    maxLength={120}
                    autoFocus
                    onChange={(e) => setColTitleDraft(e.target.value)}
                    onBlur={() => commitRename(col)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(col);
                      if (e.key === "Escape") setEditingColId(null);
                    }}
                  />
                ) : (
                  <div className="kanban-col-title">
                    {onReorderColumns && <Icon name="grip" size={14} className="kanban-col-grip" />}
                    {col.color && <span className="stage-dot" />}
                    {onRenameColumn ? (
                      <button
                        type="button"
                        className="kanban-col-name-btn"
                        title="Нажмите, чтобы переименовать колонку"
                        onClick={() => {
                          setEditingColId(col.id);
                          setColTitleDraft(col.name);
                        }}
                      >
                        {col.name}
                      </button>
                    ) : (
                      <span>{col.name}</span>
                    )}
                  </div>
                )}

                <div className="kanban-col-actions">
                  {onReorderColumns && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-xs"
                        disabled={colIndex === 0}
                        title="Сдвинуть колонку влево"
                        aria-label={`Сдвинуть ${col.name} влево`}
                        onClick={() => moveColumnStep(colIndex, -1)}
                      >
                        <Icon name="chevronLeft" size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-xs"
                        disabled={colIndex === columns.length - 1}
                        title="Сдвинуть колонку вправо"
                        aria-label={`Сдвинуть ${col.name} вправо`}
                        onClick={() => moveColumnStep(colIndex, 1)}
                      >
                        <Icon name="chevronRight" size={12} />
                      </button>
                    </>
                  )}
                  <span className="badge">{colItems.length}</span>
                  {onDeleteColumn && columns.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-xs kanban-col-delete"
                      title="Удалить колонку"
                      aria-label={`Удалить колонку ${col.name}`}
                      onClick={() => onDeleteColumn(col)}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  )}
                </div>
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
                      event.stopPropagation();
                      if (!movable) {
                        event.preventDefault();
                        return;
                      }
                      event.dataTransfer.setData("text/plain", id);
                      event.dataTransfer.effectAllowed = "move";
                      setDraggedCard({ item, colId: col.id });
                    }}
                    onDragEnd={() => {
                      setDraggedCard(null);
                      setOverColId(null);
                    }}
                  >
                    {renderCard(item)}
                  </div>
                );
              })}
            </div>

            {onQuickCreateInColumn ? (
              <div className="kanban-col-foot">
                {addingInColId === col.id ? (
                  <div className="kanban-inline-add">
                    <input
                      type="text"
                      className="input"
                      placeholder="Название задачи…"
                      maxLength={255}
                      autoFocus
                      value={quickTitle}
                      onChange={(e) => setQuickTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitQuickCreate(col.id);
                        }
                        if (e.key === "Escape") {
                          setAddingInColId(null);
                          setQuickTitle("");
                        }
                      }}
                    />
                    <div className="kanban-inline-add-actions">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => commitQuickCreate(col.id)}>
                        Добавить
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setAddingInColId(null);
                          setQuickTitle("");
                        }}
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-block"
                    onClick={() => {
                      setAddingInColId(col.id);
                      setQuickTitle("");
                    }}
                  >
                    {createLabel}
                  </button>
                )}
              </div>
            ) : onCreateInColumn ? (
              <div className="kanban-col-foot">
                <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={() => onCreateInColumn(col.id)}>
                  {createLabel}
                </button>
              </div>
            ) : null}
          </section>
        );
      })}
      {boardFooter}
    </div>
  );
}
