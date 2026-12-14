import { useState } from "react";
import { api } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import CompanyStructure from "./CompanyStructure";
import InviteEmployee from "./InviteEmployee";
import { DepartmentEditor, RoleEditor } from "./OrgEditor";
import UserAssignments from "./UserAssignments";
import "./Company.css";

const TABS = [["structure", "Структура компании"], ["employees", "Сотрудники"], ["roles", "Роли"]];

function handoverMessage(result, names) {
  if (result.status === "already_deactivated") return "Сотрудник уже был деактивирован.";
  if (!result.successor_user_id) return "Преемник не найден. Проверьте открытые сделки и задачи сотрудника.";
  const successor = names[result.successor_user_id] || "руководитель";
  if (result.delivery_status === "queued") return `Преемник: ${successor}. Передача открытых сделок и задач поставлена в очередь.`;
  if (result.delivery_status === "delivered") return `Преемник: ${successor}. Событие для передачи открытых сделок и задач отправлено.`;
  return `Преемник: ${successor}. Проверьте назначение открытых сделок и задач.`;
}

export default function Company({
  tab, departmentId, onTabChange, onWrite, canManage, canInvite, currentUserId, onCurrentUserChanged,
}) {
  const usersRequest = useApiResource("/api/users");
  const departmentsRequest = useApiResource("/api/org/departments");
  const rolesRequest = useApiResource("/api/org/roles");
  const users = usersRequest.data?.items || [];
  const departments = departmentsRequest.data?.items || [];
  const roles = rolesRequest.data?.items || [];
  const catalogReady = Boolean(departmentsRequest.data && rolesRequest.data);
  const [search, setSearch] = useState("");
  const [inviting, setInviting] = useState(false);
  const [assignmentUser, setAssignmentUser] = useState(null);
  const [departmentEditor, setDepartmentEditor] = useState(null);
  const [roleEditor, setRoleEditor] = useState(null);
  const [deactivateUser, setDeactivateUser] = useState(null);
  const [deactivation, setDeactivation] = useState(null);
  const usersById = Object.fromEntries(users.map((user) => [user.user_id, user.full_name]));
  const term = search.trim().toLocaleLowerCase("ru");
  const visibleUsers = users.filter((user) => (
    (!departmentId || user.departments?.some((department) => department.department_id === departmentId))
    && `${user.full_name} ${user.email}`.toLocaleLowerCase("ru").includes(term)
  ));

  return (
    <div className="page company-page">
      <div className="page-head">
        <h1 className="page-title">Компания</h1>
        <div className="form-actions">
          {canManage && tab === "roles" && <button className="btn btn-sm" onClick={() => setRoleEditor({})}>+ Авторская роль</button>}
          {canManage && tab === "structure" && <button className="btn btn-sm" onClick={() => setDepartmentEditor({})}>+ Отдел</button>}
          {canInvite && <button className="btn btn-primary btn-sm" onClick={() => setInviting(true)}>Пригласить сотрудника</button>}
        </div>
      </div>
      <nav className="company-tabs" aria-label="Разделы компании">
        {TABS.map(([id, label]) => (
          <button type="button" className={`tab-pill ${tab === id ? "active" : ""}`} key={id}
            aria-current={tab === id ? "page" : undefined} onClick={() => onTabChange(id)}>{label}</button>
        ))}
      </nav>

      {tab === "structure" && <CompanyStructure usersRequest={usersRequest} departmentsRequest={departmentsRequest}
        onView={(id) => { setSearch(""); onTabChange("employees", id); }}
        onEdit={canManage ? (department) => setDepartmentEditor({ department }) : null} />}

      {tab === "roles" && <section className="panel panel-pad form-stack" aria-label="Список ролей">
        <RequestState request={rolesRequest} empty={!roles.length ? "Ролей пока нет" : ""} />
        <ul className="company-roles">
          {roles.map((role) => (
            <li className="company-role-row" key={role.role_id}>
              <div>
                <strong>{role.name}</strong>
                {role.description && <p className="muted">{role.description}</p>}
              </div>
              {role.is_system
                ? <span className="badge badge-accent">Системная</span>
                : canManage && <button type="button" className="btn btn-sm" onClick={() => setRoleEditor({ role })}
                  aria-label={`Редактировать роль ${role.name}`}>Редактировать</button>}
            </li>
          ))}
        </ul>
      </section>}

      {tab === "employees" && <>
        <div className="company-filters">
          <input className="input" type="search" aria-label="Найти сотрудника" placeholder="Имя или email"
            value={search} onChange={(event) => setSearch(event.target.value)} />
          <select className="select" aria-label="Фильтр по отделу" value={departmentId}
            onChange={(event) => onTabChange("employees", event.target.value)}>
            <option value="">Все отделы</option>
            {departments.map((department) => <option key={department.department_id} value={department.department_id}>{department.name}</option>)}
          </select>
        </div>
        {deactivation && (
          <p role="status" className={`notice ${deactivation.delivery_status === "delivered" && deactivation.successor_user_id ? "notice-success" : "notice-warning"}`}>
            {deactivation.status !== "already_deactivated" && `${deactivation.name} деактивирован. `}
            {handoverMessage(deactivation, usersById)}
          </p>
        )}
        <div className="panel app-table">
          <table className="data-table">
            <thead><tr><th>Сотрудник</th><th>Роли</th><th>Отделы</th><th>Статус</th><th /></tr></thead>
            <tbody>
              {visibleUsers.map((user) => (
                <tr key={user.user_id}>
                  <td><div className="company-person">
                    <Avatar name={user.full_name} src={user.avatar} size={34} />
                    <div><strong>{user.full_name}</strong><div className="muted">{user.email}</div></div>
                  </div></td>
                  <td>{user.roles?.map((role) => role.name).join(", ") || "—"}</td>
                  <td>{user.departments?.map((department) => department.name).join(", ") || "—"}</td>
                  <td><span className={`badge ${user.is_active ? "badge-success" : "badge-danger"}`}>{user.is_active ? "Активен" : "Деактивирован"}</span></td>
                  <td>{user.is_active && <div className="form-actions company-person-actions">
                    {user.user_id !== currentUserId && <button className="btn btn-sm" onClick={() => onWrite(user.user_id)}>Написать</button>}
                    {canManage && <button className="btn btn-sm" disabled={!catalogReady} onClick={() => setAssignmentUser(user)}>Назначения</button>}
                    {canManage && user.user_id !== currentUserId && (
                      <button className="btn btn-danger btn-sm" onClick={() => setDeactivateUser(user)}>Деактивировать</button>
                    )}
                  </div>}</td>
                </tr>
              ))}
              {(!visibleUsers.length || usersRequest.error) && <tr><td colSpan={5}>
                <RequestState request={usersRequest} empty={users.length ? "Подходящих сотрудников нет" : "Сотрудников пока нет"} />
              </td></tr>}
            </tbody>
          </table>
        </div>
      </>}

      {inviting && <InviteEmployee rolesRequest={rolesRequest} departmentsRequest={departmentsRequest} onClose={() => setInviting(false)} />}
      {assignmentUser && <UserAssignments user={assignmentUser} roles={roles} departments={departments}
        onClose={() => setAssignmentUser(null)} onSaved={(updated) => { usersRequest.reload(); onCurrentUserChanged?.(updated); }} />}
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
