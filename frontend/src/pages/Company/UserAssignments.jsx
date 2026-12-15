import { useState } from "react";
import { api } from "../../api/client";
import CheckboxGroup from "../../components/CheckboxGroup/CheckboxGroup";
import Modal from "../../components/Modal/Modal";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";

export const EMPTY_ASSIGNMENTS = { role_ids: [], department_ids: [] };

export function AssignmentFields({ roles, departments, value, onChange }) {
  return (
    <div className="field-pair">
      <CheckboxGroup
        label="Роли"
        options={roles.map((role) => ({ id: role.role_id, name: role.name }))}
        value={value.role_ids}
        onChange={(role_ids) => onChange({ ...value, role_ids })}
      />
      <CheckboxGroup
        label="Отделы"
        options={departments.map((department) => ({ id: department.department_id, name: department.name }))}
        value={value.department_ids}
        onChange={(department_ids) => onChange({ ...value, department_ids })}
      />
    </div>
  );
}

export default function UserAssignments({ user, roles, departments, onClose, onSaved }) {
  const [value, setValue] = useState(() => ({
    role_ids: user.direct_role_ids ?? user.role_ids ?? (user.roles || []).map((role) => role.role_id),
    department_ids: user.department_ids ?? (user.departments || []).map((department) => department.department_id),
  }));
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };

  return (
    <Modal title={`Назначения · ${user.full_name}`} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          const userContext = await api(`/api/org/users/${user.user_id}/assignments`, { method: "PUT", body: value });
          onSaved(userContext);
          onClose();
          toast("Назначения сохранены");
        });
      }}>
        <AssignmentFields roles={roles} departments={departments} value={value} onChange={setValue} />
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={close} disabled={pending}>Отмена</button>
          <button className="btn btn-primary" disabled={pending}>Сохранить</button>
        </div>
      </form>
    </Modal>
  );
}
