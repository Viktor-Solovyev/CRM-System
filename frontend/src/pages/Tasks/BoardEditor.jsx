import { useState } from "react";
import { api } from "../../api/client";
import CheckboxGroup from "../../components/CheckboxGroup/CheckboxGroup";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";

export default function BoardEditor({ board, onClose, onSaved }) {
  const [value, setValue] = useState({
    name: board?.name || "",
    scope_type: board?.scope_type || "team",
    description: board?.description || "",
    department_id: board?.department_id || "",
    member_ids: board?.member_ids || [],
  });
  const users = useApiResource("/api/users");
  const departments = useApiResource(!board && value.scope_type === "department" ? "/api/org/departments" : null);
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  const set = (field, data) => setValue((current) => ({ ...current, [field]: data }));
  const needsDepartment = !board && value.scope_type === "department";
  const ready = users.data && (!needsDepartment || (departments.data && value.department_id));

  return (
    <Modal title={board ? `Участники · ${board.name}` : "Новая доска задач"} width={550} onClose={close}>
      {board && !Array.isArray(board.member_ids) ? (
        <p className="notice notice-warning">Сервер пока не передаёт список участников этой доски. Изменение состава временно недоступно.</p>
      ) : (
        <form className="form-stack" onSubmit={(event) => {
          event.preventDefault();
          submit(async () => {
            if (!board && value.name.trim().length < 2) throw new Error("Введите название доски.");
            await api(board ? `/api/boards/${board.board_id}/members` : "/api/boards", {
              method: board ? "PUT" : "POST",
              body: board ? { member_ids: value.member_ids } : {
                ...value, name: value.name.trim(), department_id: value.scope_type === "department" ? value.department_id : null,
              },
            });
            toast(board ? "Состав доски сохранён" : "Доска создана");
            onSaved();
            onClose();
          });
        }}>
          {!board && <>
            <label className="field">Название доски
              <input className="input" value={value.name} minLength={2} maxLength={150} required
                onChange={(event) => set("name", event.target.value)} />
            </label>
            <label className="field">Описание
              <textarea className="textarea" maxLength={1000} value={value.description} onChange={(event) => set("description", event.target.value)} />
            </label>
            <label className="field">Кому доступна доска
              <select className="select" value={value.scope_type} onChange={(event) => set("scope_type", event.target.value)}>
                <option value="team">Команда</option><option value="department">Отдел</option><option value="company">Компания</option>
              </select>
            </label>
            {needsDepartment && <>
              <label className="field">Отдел
                <select className="select" required value={value.department_id} onChange={(event) => set("department_id", event.target.value)}>
                  <option value="">Выберите отдел</option>
                  {departments.data?.items?.map((department) => <option key={department.department_id} value={department.department_id}>{department.name}</option>)}
                </select>
              </label>
              <RequestState request={departments} />
            </>}
          </>}
          <RequestState request={users} />
          {users.data && <CheckboxGroup label="Участники доски"
            options={users.data.items.filter((user) => user.is_active !== false || value.member_ids.includes(user.user_id))
              .map((user) => ({ id: user.user_id, name: user.full_name }))}
            value={value.member_ids} onChange={(ids) => set("member_ids", ids)} />}
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn" disabled={pending} onClick={close}>Отмена</button>
            <button className="btn btn-primary" disabled={pending || !ready}>{board ? "Сохранить" : "Создать"}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
