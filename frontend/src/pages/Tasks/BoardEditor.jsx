import { useState } from "react";
import { api } from "../../api/client";
import CheckboxGroup from "../../components/CheckboxGroup/CheckboxGroup";
import Icon from "../../components/Icon/Icon";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import { BOARD_ACCENT_COLORS } from "./taskStatus";

export function BoardForm({ board, onSaved, onCancel, onDeleted, submitLabel }) {
  const isEdit = Boolean(board);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [value, setValue] = useState({
    name: board?.name || "",
    description: board?.description || "",
    visibility: board?.visibility || "public",
    accent_color: board?.accent_color || BOARD_ACCENT_COLORS[0],
    scope_type: board?.scope_type || "team",
    department_id: board?.department_id || "",
    member_ids: board?.member_ids || [],
    columns: board?.columns?.length
      ? board.columns.map((c) => ({ column_id: c.column_id, name: c.name }))
      : [
        { name: "К выполнению" },
        { name: "В работе" },
        { name: "На проверке" },
        { name: "Готово" },
      ],
  });

  const users = useApiResource(!isEdit ? "/api/users" : null);
  const departments = useApiResource(!isEdit && value.scope_type === "department" ? "/api/org/departments" : null);
  const { pending, error, submit } = useSubmit();
  const set = (field, data) => setValue((current) => ({ ...current, [field]: data }));
  const needsDepartment = !isEdit && value.scope_type === "department";
  const ready = isEdit || (users.data && (!needsDepartment || (departments.data && value.department_id)));

  const updateColumnName = (idx, nextName) => {
    setValue((curr) => ({
      ...curr,
      columns: curr.columns.map((c, i) => (i === idx ? { ...c, name: nextName } : c)),
    }));
  };

  const addColumn = () => {
    setValue((curr) => ({
      ...curr,
      columns: [...curr.columns, { name: "" }],
    }));
  };

  const removeColumn = (idx) => {
    setValue((curr) => ({
      ...curr,
      columns: curr.columns.length > 1 ? curr.columns.filter((_, i) => i !== idx) : curr.columns,
    }));
  };

  return (
    <>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          const cleanName = value.name.trim();
          if (cleanName.length < 2) throw new Error("Введите название доски.");
          const cleanCols = value.columns
            .map((c) => ({ ...c, name: c.name.trim() }))
            .filter((c) => c.name.length > 0);
          if (!cleanCols.length) throw new Error("Добавьте хотя бы одну колонку.");

          let saved;
          if (isEdit) {
            saved = await api(`/api/boards/${board.board_id}`, {
              method: "PATCH",
              body: {
                name: cleanName,
                description: value.description.trim(),
                visibility: value.visibility,
                accent_color: value.accent_color,
                columns: cleanCols,
              },
            });
            toast("Настройки доски сохранены");
          } else {
            saved = await api("/api/boards", {
              method: "POST",
              body: {
                name: cleanName,
                description: value.description.trim(),
                visibility: value.visibility,
                accent_color: value.accent_color,
                scope_type: value.scope_type,
                department_id: value.scope_type === "department" ? value.department_id : null,
                member_ids: value.member_ids,
                columns: cleanCols.map((c) => c.name),
              },
            });
            toast("Доска создана");
          }
          onSaved?.(saved);
        });
      }}>
        <label className="field">Название доски
          <input className="input" value={value.name} minLength={2} maxLength={150} required
            onChange={(event) => set("name", event.target.value)} />
        </label>
        <label className="field">Описание
          <textarea className="textarea" maxLength={1000} value={value.description}
            onChange={(event) => set("description", event.target.value)} />
        </label>
        <div className="field-pair">
          <label className="field">Доступность доски
            <select className="select" value={value.visibility} onChange={(event) => set("visibility", event.target.value)}>
              <option value="public">Открытая — видят все с правами, можно вступить</option>
              <option value="private">Закрытая — только по приглашению</option>
            </select>
          </label>
          {!isEdit && (
            <label className="field">Масштаб доски
              <select className="select" value={value.scope_type} onChange={(event) => set("scope_type", event.target.value)}>
                <option value="team">Команда</option>
                <option value="department">Отдел</option>
                <option value="company">Компания</option>
              </select>
            </label>
          )}
        </div>
        <div className="field">
          <span>Цвет оформления (для превью доски)</span>
          <div className="color-swatches">
            {BOARD_ACCENT_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`color-swatch ${value.accent_color === hex ? "active" : ""}`}
                style={{ background: hex }}
                aria-label={`Цвет ${hex}`}
                onClick={() => set("accent_color", hex)}
              />
            ))}
          </div>
        </div>
        {needsDepartment && <>
          <label className="field">Отдел
            <select className="select" required value={value.department_id} onChange={(event) => set("department_id", event.target.value)}>
              <option value="">Выберите отдел</option>
              {departments.data?.items?.map((department) => <option key={department.department_id} value={department.department_id}>{department.name}</option>)}
            </select>
          </label>
          <RequestState request={departments} />
        </>}
        <div className="field">
          <span>Колонки канбан-доски</span>
          <div className="board-columns-editor">
            {value.columns.map((col, idx) => (
              <div key={col.column_id || `new-${idx}`} className="board-column-row">
                <input
                  className="input"
                  value={col.name}
                  placeholder={`Колонка ${idx + 1}`}
                  maxLength={120}
                  onChange={(e) => updateColumnName(idx, e.target.value)}
                />
                {value.columns.length > 1 && (
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => removeColumn(idx)} title="Удалить колонку">
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
            ))}
            <div>
              <button type="button" className="btn btn-sm" onClick={addColumn}>+ Колонка</button>
            </div>
          </div>
        </div>
        {!isEdit && (
          <>
            <RequestState request={users} />
            {users.data && (
              <CheckboxGroup
                label="Начальные участники"
                options={users.data.items.filter((user) => user.is_active !== false)
                  .map((user) => ({ id: user.user_id, name: user.full_name }))}
                value={value.member_ids}
                onChange={(ids) => set("member_ids", ids)}
              />
            )}
          </>
        )}
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          {isEdit && (
            <button type="button" className="btn btn-danger" disabled={pending} onClick={() => setConfirmDelete(true)}>
              Удалить доску
            </button>
          )}
          {onCancel && <button type="button" className="btn" disabled={pending} onClick={onCancel}>Отмена</button>}
          <button className="btn btn-primary" disabled={pending || !ready}>{submitLabel || (isEdit ? "Сохранить" : "Создать")}</button>
        </div>
      </form>
      {confirmDelete && isEdit && (
        <ConfirmAction
          title="Удаление доски"
          buttonLabel="Удалить доску"
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api(`/api/boards/${board.board_id}`, { method: "DELETE" });
            toast("Доска удалена");
            onDeleted?.();
          }}
        >
          <p>Удалить доску «{board.name}»? Задачи останутся без привязки к этой доске.</p>
        </ConfirmAction>
      )}
    </>
  );
}

export default function BoardEditor({ board, onClose, onSaved, onDeleted }) {
  return (
    <Modal title={board ? `Настройки · ${board.name}` : "Новая доска задач"} onClose={onClose}>
      <BoardForm
        board={board}
        onCancel={onClose}
        onSaved={(saved) => {
          onSaved?.(saved);
          onClose();
        }}
        onDeleted={() => {
          onClose();
          onDeleted?.();
        }}
      />
    </Modal>
  );
}
