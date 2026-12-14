import { useState } from "react";
import { api } from "../../api/client";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import { DepartmentEditor, RoleEditor } from "./OrgEditor";
import UserAssignments, { AssignmentFields, EMPTY_ASSIGNMENTS } from "./UserAssignments";

export default function Company({ canManage, canInvite, currentUserId, onCurrentUserChanged }) {
  const usersRequest = useApiResource("/api/users");
  const departmentsRequest = useApiResource("/api/org/departments");
  const rolesRequest = useApiResource("/api/org/roles");
  const users = usersRequest.data?.items || [];
  const departments = departmentsRequest.data?.items || [];
  const roles = rolesRequest.data?.items || [];
  const catalogReady = Boolean(departmentsRequest.data && rolesRequest.data);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteAssignments, setInviteAssignments] = useState(EMPTY_ASSIGNMENTS);
  const [assignmentUser, setAssignmentUser] = useState(null);
  const [departmentEditor, setDepartmentEditor] = useState(null);
  const [roleEditor, setRoleEditor] = useState(null);
  const [deactivateUser, setDeactivateUser] = useState(null);
  const [deactivation, setDeactivation] = useState(null);
  const inviteAction = useSubmit();

  function createInvite(event) {
    event.preventDefault();
    inviteAction.submit(async () => {
      const result = await api("/api/auth/invites", {
        method: "POST",
        body: { email: inviteEmail.trim(), ...inviteAssignments },
      });
      setInviteLink(`${window.location.origin}${result.invite_path}`);
      setInviteEmail("");
      setInviteAssignments(EMPTY_ASSIGNMENTS);
      toast("Ссылка-приглашение создана");
    });
  }

  const usersById = Object.fromEntries(users.map((user) => [user.user_id, user.full_name]));
  function renderDepartmentTree(parentId = null) {
    const children = departments.filter((department) => (department.parent_id || null) === parentId);
    return children.length ? (
      <ul className="department-tree">
        {children.map((department) => (
          <li key={department.department_id}>
            <div className="panel department-row">
              <strong>{department.name}</strong>
              <span className="muted">Руководитель · {usersById[department.head_user_id] || "не назначен"}</span>
              {canManage && <button className="btn btn-sm push-end" onClick={() => setDepartmentEditor({ department })}
                aria-label={`Редактировать отдел ${department.name}`}>Редактировать</button>}
            </div>
            {renderDepartmentTree(department.department_id)}
          </li>
        ))}
      </ul>
    ) : null;
  }

  return (
    <div className="page company-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Компания и структура</h1>
          <p className="page-sub">Отделы, авторские роли, сотрудники и приглашения</p>
        </div>
        {canManage && <button className="btn btn-sm" onClick={() => setRoleEditor({})}>+ Авторская роль</button>}
      </div>
      {canInvite && <div className="panel panel-pad form-stack">
        <h3>Пригласить сотрудника</h3>
        <form className="form-stack" onSubmit={createInvite}>
          <fieldset className="form-fieldset form-stack" disabled={inviteAction.pending}>
            <div className="inline-form">
              <input type="email" aria-label="Email сотрудника" className="input" placeholder="email@company.local"
                value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} required />
              <button className="btn btn-primary" disabled={!catalogReady}>Создать ссылку</button>
            </div>
            {catalogReady
              ? <AssignmentFields roles={roles} departments={departments} value={inviteAssignments} onChange={setInviteAssignments} />
              : <><RequestState request={rolesRequest} /><RequestState request={departmentsRequest} /></>}
          </fieldset>
          {inviteAction.error && <p className="notice notice-error" role="alert">{inviteAction.error}</p>}
        </form>
        {inviteLink && <div className="notice notice-success mono preserve-lines">
          <a href={inviteLink} target="_blank" rel="noreferrer">{inviteLink}</a>
        </div>}
      </div>}

      <div className="panel panel-pad form-stack">
        <div className="section-heading">
          <h3>Дерево отделов</h3>
          {canManage && <button className="btn btn-sm" onClick={() => setDepartmentEditor({})}>+ Отдел</button>}
        </div>
        <RequestState request={departmentsRequest} empty={!departments.length ? "Отделов пока нет" : ""} />
        {renderDepartmentTree()}
      </div>

      <div className="panel panel-pad form-stack">
        <h3>Роли ({roles.length})</h3>
        <RequestState request={rolesRequest} empty={!roles.length ? "Ролей пока нет" : ""} />
        <div className="tabs-row">
          {roles.map((role) => role.is_system || !canManage
            ? <span key={role.role_id} className={`badge ${role.is_system ? "badge-accent" : ""}`}>{role.name}</span>
            : <button key={role.role_id} className="btn btn-sm" onClick={() => setRoleEditor({ role })}
                aria-label={`Редактировать роль ${role.name}`}>{role.name}</button>)}
        </div>
      </div>

      {deactivation && (
        <p role="status" className={`notice ${deactivation.successor_user_id ? "notice-success" : "notice-warning"}`}>
          {deactivation.name} деактивирован. {deactivation.successor_user_id
            ? `Найден преемник · ${usersById[deactivation.successor_user_id] || "руководитель"}. Передача работы выполняется отдельно.`
            : "Преемник не найден. Проверьте открытые сделки и задачи сотрудника."}
        </p>
      )}
      <div className="panel app-table">
        <table className="data-table">
          <thead><tr><th>Сотрудник</th><th>Роли</th><th>Отделы</th><th>Статус</th><th /></tr></thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.user_id}>
                <td><strong>{user.full_name}</strong><div className="muted">{user.email}</div></td>
                <td>{user.roles?.map((role) => role.name).join(", ") || "—"}</td>
                <td>{user.departments?.map((department) => department.name).join(", ") || "—"}</td>
                <td><span className={`badge ${user.is_active ? "badge-success" : "badge-danger"}`}>{user.is_active ? "Активен" : "Деактивирован"}</span></td>
                <td>{canManage && user.is_active && (
                  <div className="form-actions">
                    <button className="btn btn-sm" disabled={!catalogReady} onClick={() => setAssignmentUser(user)}>Назначения</button>
                    {user.user_id !== currentUserId && <button className="btn btn-danger btn-sm" onClick={() => setDeactivateUser(user)}>Деактивировать</button>}
                  </div>
                )}</td>
              </tr>
            ))}
            {(!users.length || usersRequest.error) && <tr><td colSpan={5}><RequestState request={usersRequest} empty="Сотрудников пока нет" /></td></tr>}
          </tbody>
        </table>
      </div>

      {assignmentUser && (
        <UserAssignments user={assignmentUser} roles={roles} departments={departments} onClose={() => setAssignmentUser(null)}
          onSaved={(updated) => { usersRequest.reload(); onCurrentUserChanged?.(updated); }} />
      )}
      {departmentEditor && <DepartmentEditor {...departmentEditor} departments={departments} users={users}
        onClose={() => setDepartmentEditor(null)} onSaved={() => { departmentsRequest.reload(); usersRequest.reload(); }} />}
      {roleEditor && <RoleEditor {...roleEditor} onClose={() => setRoleEditor(null)} onSaved={() => { rolesRequest.reload(); usersRequest.reload(); }} />}
      {deactivateUser && <ConfirmAction title="Деактивация сотрудника" buttonLabel="Деактивировать"
        onClose={() => setDeactivateUser(null)} onConfirm={async () => {
          const result = await api(`/api/users/${deactivateUser.user_id}/deactivate`, { method: "POST" });
          setDeactivation({ ...result, name: deactivateUser.full_name });
          usersRequest.reload();
        }}>
        <p>У сотрудника {deactivateUser.full_name} будет закрыт доступ к CRM. Система попробует найти преемника для открытых сделок и задач.</p>
      </ConfirmAction>}
    </div>
  );
}
