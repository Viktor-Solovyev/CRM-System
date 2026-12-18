import { useState } from "react";
import { api } from "../../api/client";
import CheckboxGroup from "../../components/CheckboxGroup/CheckboxGroup";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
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
  const path = `/api/org/users/${encodeURIComponent(user.user_id)}/assignments`;
  const assignmentsRequest = useApiResource(path);
  const rolesRequest = useApiResource(roles ? null : "/api/org/roles");
  const departmentsRequest = useApiResource(departments ? null : "/api/org/departments");
  const [draft, setDraft] = useState(null);
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  const value = draft ?? assignmentsRequest.data;
  const roleOptions = roles ?? rolesRequest.data?.items;
  const departmentOptions = departments ?? departmentsRequest.data?.items;
  const requests = [assignmentsRequest, rolesRequest, departmentsRequest];
  const requestErrors = requests.filter((request) => request.error);
  const ready = value && roleOptions && departmentOptions && !requestErrors.length;

  return (
    <Modal title={`Назначения · ${user.full_name}`} onClose={close}>
      {requestErrors.map((request) => <RequestState key={requests.indexOf(request)} request={request} />)}
      {!ready && !requestErrors.length && <p className="muted" role="status">Загрузка назначений…</p>}
      {ready && <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          const userContext = await api(path, { method: "PUT", body: value });
          onSaved(userContext);
          onClose();
          toast("Назначения сохранены");
        });
      }}>
        <fieldset className="form-fieldset" disabled={pending}>
          <AssignmentFields roles={roleOptions} departments={departmentOptions} value={value} onChange={setDraft} />
        </fieldset>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={close} disabled={pending}>Отмена</button>
          <button className="btn btn-primary" disabled={pending}>Сохранить</button>
        </div>
      </form>}
    </Modal>
  );
}
