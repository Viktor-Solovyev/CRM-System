import { useState } from "react";
import { api } from "../../api/client";
import { EmployeeLink } from "../Profile/EmployeeCard";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import CompanyStructure from "./CompanyStructure";
import DepartmentWizard from "./DepartmentWizard";
import InviteEmployee from "./InviteEmployee";
import { CompanyDirectorEditor, DepartmentEditor } from "./OrgEditor";
import { getDepartmentGroups } from "./orgHierarchy";
import PermissionsMatrix from "./PermissionsMatrix";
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
  tab, departmentId, onTabChange, canManage, canInvite, currentUserId, assignmentsRevision, onAssignmentsChanged, onCurrentUserChanged,
}) {
  const usersRequest = useApiResource("/api/users", assignmentsRevision);
  const departmentsRequest = useApiResource("/api/org/departments");
  const rolesRequest = useApiResource("/api/org/roles", assignmentsRevision);
  const companyRequest = useApiResource("/api/org/company");
  const users = usersRequest.data?.items || [];
  const departments = departmentsRequest.data?.items || [];
  const roles = rolesRequest.data?.items || [];
  const directorUserId = companyRequest.data?.director_user_id || null;
  const catalogReady = Boolean(departmentsRequest.data && rolesRequest.data);
  const [search, setSearch] = useState("");
  const [inviting, setInviting] = useState(false);
  const [assignmentUser, setAssignmentUser] = useState(null);
  const [companyEditor, setCompanyEditor] = useState(false);
  const [departmentEditor, setDepartmentEditor] = useState(null);
  const [departmentWizard, setDepartmentWizard] = useState(null);
  const [membersDepartmentId, setMembersDepartmentId] = useState(null);
  const [deactivateUser, setDeactivateUser] = useState(null);
  const [deactivation, setDeactivation] = useState(null);
  const usersById = Object.fromEntries(users.map((user) => [user.user_id, user.full_name]));
  const term = search.trim().toLocaleLowerCase("ru");
  const departmentFilterIds = departmentId
    ? new Set(getDepartmentGroups(departmentId, departments, users, directorUserId).allMembers.map((user) => user.user_id))
    : null;
  const visibleUsers = users.filter((user) => (
    (!departmentFilterIds || departmentFilterIds.has(user.user_id))
    && `${user.full_name} ${user.email}`.toLocaleLowerCase("ru").includes(term)
  ));
  const activeUsers = users.filter((user) => user.is_active !== false);
  const modalGroup = membersDepartmentId === null
    ? null
    : getDepartmentGroups(membersDepartmentId, departments, activeUsers, directorUserId);

  return (
    <div className="page company-page">
      <div className="page-head">
        <h1 className="page-title">Компания</h1>
        <div className="form-actions">
          {canInvite && <button className="btn btn-primary btn-sm" onClick={() => setInviting(true)}>Пригласить сотрудника</button>}
        </div>
      </div>
      <nav className="company-tabs" aria-label="Разделы компании">
        {TABS.map(([id, label]) => (
          <button type="button" className={`tab-pill ${tab === id ? "active" : ""}`} key={id}
            aria-current={tab === id ? "page" : undefined} onClick={() => { setMembersDepartmentId(null); onTabChange(id); }}>{label}</button>
        ))}
      </nav>

      {tab === "structure" && <CompanyStructure usersRequest={usersRequest} departmentsRequest={departmentsRequest}
        directorUserId={directorUserId}
        onView={(id) => setMembersDepartmentId(id)}
        onEdit={canManage ? (department) => setDepartmentEditor({ department }) : null}
        onEditCompany={canManage ? () => setCompanyEditor(true) : null}
        onAdd={canManage ? (parentId) => setDepartmentWizard({ parentId }) : null} />}

      {tab === "roles" && (
        <PermissionsMatrix
          key={currentUserId}
          currentUserId={currentUserId}
          rolesRequest={rolesRequest}
          users={users}
          departments={departments}
          canManage={canManage}
          onRolesChanged={() => {
            rolesRequest.reload();
            usersRequest.reload();
            api("/api/auth/me").then((data) => onCurrentUserChanged?.(data.user)).catch(() => {});
          }}
        />
      )}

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
                    <EmployeeLink user={user} variant="avatar" size={34} />
                    <div><strong><EmployeeLink user={user} variant="name" /></strong><div className="muted">{user.email}</div></div>
                  </div></td>
                  <td>{user.roles?.map((role) => role.name).join(", ") || "—"}</td>
                  <td>{user.departments?.map((department) => department.name).join(", ") || "—"}</td>
                  <td><span className={`badge ${user.is_active ? "badge-success" : "badge-danger"}`}>{user.is_active ? "Активен" : "Деактивирован"}</span></td>
                  <td>{user.is_active && <div className="form-actions company-person-actions">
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

      {tab === "structure" && modalGroup && (
        <Modal
          title={`Сотрудники · ${membersDepartmentId === "" ? "Компания" : (modalGroup.department?.name || "Отдел")}`}
          compact
          onClose={() => setMembersDepartmentId(null)}
          footer={<button type="button" className="btn" onClick={() => setMembersDepartmentId(null)}>Закрыть</button>}
        >
          <div className="company-modal-sections">
            {modalGroup.department?.description && (
              <p className="muted">{modalGroup.department.description}</p>
            )}
            <section aria-label={modalGroup.leaderLabel}>
              <h4 className="company-modal-section-title">{modalGroup.leaderLabel}</h4>
              {modalGroup.leader ? (
                <ul className="company-modal-list">
                  <ModalEmployeeRow
                    user={modalGroup.leader}
                    badgeLabel={modalGroup.leaderLabel}
                    showDepartments={!membersDepartmentId}
                    canManage={canManage}
                    catalogReady={catalogReady}
                    onAssign={setAssignmentUser}
                  />
                </ul>
              ) : (
                <p className="muted">Не назначен</p>
              )}
            </section>
            <hr className="company-modal-divider" />
            <section aria-label="Сотрудники">
              <h4 className="company-modal-section-title">Сотрудники</h4>
              {modalGroup.employees.length ? (
                <ul className="company-modal-list">
                  {modalGroup.employees.map((user) => {
                    const childDepts = modalGroup.childHeadDepartments.get(user.user_id);
                    return (
                      <ModalEmployeeRow
                        key={user.user_id}
                        user={user}
                        subRoleNote={childDepts ? `Руководитель: ${childDepts.join(", ")}` : ""}
                        showDepartments={!membersDepartmentId}
                        canManage={canManage}
                        catalogReady={catalogReady}
                        onAssign={setAssignmentUser}
                      />
                    );
                  })}
                </ul>
              ) : (
                <p className="muted">{membersDepartmentId ? "В этом отделе пока нет сотрудников" : "Других сотрудников пока нет"}</p>
              )}
            </section>
          </div>
        </Modal>
      )}
      {inviting && <InviteEmployee rolesRequest={rolesRequest} departmentsRequest={departmentsRequest}
        users={users} canManage={canManage} onClose={() => setInviting(false)}
        onOrganizationChanged={() => { usersRequest.reload(); departmentsRequest.reload(); }} />}
      {assignmentUser && <UserAssignments user={assignmentUser} roles={roles} departments={departments}
        onClose={() => setAssignmentUser(null)} onSaved={onAssignmentsChanged} />}
      {companyEditor && <CompanyDirectorEditor directorUserId={directorUserId} users={users}
        onClose={() => setCompanyEditor(false)} onSaved={() => {
          companyRequest.reload();
          usersRequest.reload();
          api("/api/auth/me").then((data) => onCurrentUserChanged?.(data.user)).catch(() => {});
        }} />}
      {departmentEditor && <DepartmentEditor {...departmentEditor} departments={departments} users={users}
        onClose={() => setDepartmentEditor(null)} onSaved={() => { departmentsRequest.reload(); usersRequest.reload(); companyRequest.reload(); }} />}
      {departmentWizard && <DepartmentWizard initialParentId={departmentWizard.parentId} departments={departments} users={users}
        onClose={() => setDepartmentWizard(null)} onSaved={() => { departmentsRequest.reload(); usersRequest.reload(); }} />}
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

function ModalEmployeeRow({ user, badgeLabel = "", subRoleNote = "", showDepartments = false, canManage, catalogReady, onAssign }) {
  const roleNames = user.roles?.map((role) => role.name).join(", ");
  const deptNames = showDepartments ? user.departments?.map((department) => department.name).join(", ") : "";
  const meta = [subRoleNote, roleNames, deptNames].filter(Boolean).join(" · ");
  return (
    <li className="company-modal-person">
      <div className="company-person">
        <EmployeeLink user={user} variant="avatar" size={36} />
        <div className="company-modal-person-info">
          <div className="company-modal-person-head">
            <strong><EmployeeLink user={user} variant="name" /></strong>
            {badgeLabel && <span className="badge badge-accent">{badgeLabel}</span>}
          </div>
          <div className="muted">{user.email}</div>
          {meta && <div className="company-modal-meta muted">{meta}</div>}
        </div>
      </div>
      {canManage && (
        <div className="form-actions">
          <button type="button" className="btn btn-sm" disabled={!catalogReady} onClick={() => onAssign(user)}>
            Назначения
          </button>
        </div>
      )}
    </li>
  );
}
