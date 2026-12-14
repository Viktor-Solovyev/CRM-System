import { useState } from "react";
import { api } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";

const DEFAULT_ROLE_PERMISSIONS = { "deals.view": true, "contacts.view": true, "tasks.view": true };
const ROLE_PERMISSIONS = [
  ["deals.view", "Просмотр сделок"],
  ["deals.edit", "Создание и редактирование своих сделок"],
  ["deals.edit_all", "Редактирование всех сделок и смена ответственного"],
  ["pipelines.manage", "Настройка воронок"],
  ["contacts.view", "Просмотр клиентов"],
  ["contacts.edit", "Редактирование клиентов"],
  ["tasks.view", "Просмотр задач"],
  ["tasks.create", "Создание задач"],
  ["tasks.boards.manage", "Управление досками задач"],
];

function DepartmentFields({ value, onChange, departments, users, currentId }) {
  const excluded = new Set(currentId ? [currentId] : []);
  if (currentId) {
    const childrenByParent = Map.groupBy(departments, (department) => department.parent_id);
    const ids = [currentId];
    for (const id of ids) {
      for (const child of childrenByParent.get(id) || []) {
        if (!excluded.has(child.department_id)) {
          excluded.add(child.department_id);
          ids.push(child.department_id);
        }
      }
    }
  }
  return (
    <>
      <label className="field">Название отдела
        <input className="input" value={value.name} minLength={2} maxLength={150} required
          onChange={(event) => onChange({ ...value, name: event.target.value })} />
      </label>
      <label className="field">Родительский отдел
        <select className="select" value={value.parent_id || ""} onChange={(event) => onChange({ ...value, parent_id: event.target.value || null })}>
          <option value="">Корневой отдел</option>
          {departments.filter((department) => !excluded.has(department.department_id)).map((department) => (
            <option key={department.department_id} value={department.department_id}>{department.name}</option>
          ))}
        </select>
      </label>
      <label className="field">Руководитель
        <select className="select" value={value.head_user_id || ""} onChange={(event) => onChange({ ...value, head_user_id: event.target.value || null })}>
          <option value="">Без руководителя</option>
          {users.filter((user) => user.is_active || user.user_id === value.head_user_id).map((user) => (
            <option key={user.user_id} value={user.user_id}>{user.full_name}</option>
          ))}
        </select>
      </label>
    </>
  );
}

export function DepartmentEditor({ department, departments, users, onSaved, onClose }) {
  const [value, setValue] = useState({
    name: department?.name || "",
    parent_id: department?.parent_id || null,
    head_user_id: department?.head_user_id || null,
  });
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  return (
    <Modal title={department ? `Отдел · ${department.name}` : "Новый отдел"} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          if (value.name.trim().length < 2) throw new Error("Введите название отдела.");
          await api(department ? `/api/org/departments/${department.department_id}` : "/api/org/departments", {
            method: department ? "PATCH" : "POST", body: { ...value, name: value.name.trim() },
          });
          onSaved();
          onClose();
          toast(department ? "Отдел обновлён" : "Отдел добавлен");
        });
      }}>
        <DepartmentFields value={value} onChange={setValue} departments={departments} users={users} currentId={department?.department_id} />
        <EditorFooter pending={pending} error={error} onClose={close} label={department ? "Сохранить" : "Добавить отдел"} />
      </form>
    </Modal>
  );
}

export function RoleEditor({ role, onSaved, onClose }) {
  const [value, setValue] = useState({
    name: role?.name || "",
    description: role?.description || "",
    permissions: role?.permissions || DEFAULT_ROLE_PERMISSIONS,
  });
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  return (
    <Modal title={role ? `Роль · ${role.name}` : "Новая авторская роль"} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          if (value.name.trim().length < 2) throw new Error("Введите название роли.");
          await api(role ? `/api/org/roles/${role.role_id}` : "/api/org/roles", {
            method: role ? "PATCH" : "POST", body: { ...value, name: value.name.trim() },
          });
          onSaved();
          onClose();
          toast(role ? "Роль обновлена" : "Роль создана");
        });
      }}>
        <label className="field">Название роли
          <input className="input" minLength={2} maxLength={120} required value={value.name}
            onChange={(event) => setValue({ ...value, name: event.target.value })} />
        </label>
        <label className="field">Описание роли
          <textarea className="textarea" maxLength={500} value={value.description}
            onChange={(event) => setValue({ ...value, description: event.target.value })} />
        </label>
        <fieldset className="option-group">
          <legend>Основные права</legend>
          <div className="option-group-items">
            {ROLE_PERMISSIONS.map(([key, label]) => (
              <label key={key}>
                <input type="checkbox" checked={Boolean(value.permissions[key])} onChange={(event) => setValue({
                  ...value, permissions: { ...value.permissions, [key]: event.target.checked },
                })} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <EditorFooter pending={pending} error={error} onClose={close} label={role ? "Сохранить" : "Создать роль"} />
      </form>
    </Modal>
  );
}

function EditorFooter({ pending, error, onClose, label }) {
  return (
    <>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn" disabled={pending} onClick={onClose}>Отмена</button>
        <button className="btn btn-primary" disabled={pending}>{label}</button>
      </div>
    </>
  );
}
