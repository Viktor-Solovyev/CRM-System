import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { EmployeeLink } from "../Profile/EmployeeCard";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import SearchInput from "../../components/SearchInput/SearchInput";
import SortableHeader from "../../components/SortableHeader/SortableHeader";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { formatDateTime } from "../../utils/format";
import { toast } from "../../utils/toast";
import CompanyStructure from "./CompanyStructure";
import DepartmentWizard from "./DepartmentWizard";
import InviteEmployee from "./InviteEmployee";
import { CompanyDirectorEditor, DepartmentEditor } from "./OrgEditor";
import { getDepartmentGroups } from "./orgHierarchy";
import PermissionsMatrix from "./PermissionsMatrix";
import UserAssignments from "./UserAssignments";
import "./Company.css";

const TABS = [["structure", "Структура компании"], ["employees", "Сотрудники"], ["roles", "Роли"]];
const employeeRoles = (user) => user.roles?.map((role) => role.name).join(", ");
const employeeDepartments = (user) => user.departments?.map((department) => department.name).join(", ");
const employeeStatus = (user) => user.is_active ? "Активен" : "Деактивирован";
const EMPLOYEE_COLUMNS = [
  ["Сотрудник", (user) => user.full_name],
  ["Роли", employeeRoles],
  ["Отделы", employeeDepartments],
  ["Статус", employeeStatus],
];
const compareEmployeeText = new Intl.Collator("ru", { sensitivity: "base" }).compare;
const ARCHIVE_COLUMNS = [["full_name", "Сотрудник"], ["deleted_at", "Удалён"], ["expires_at", "Окончательное удаление"]];

function handoverMessage(result, names) {
  if (!result.successor_user_id) return "Преемник не найден. Проверьте открытые сделки и задачи сотрудника.";
  const successor = names[result.successor_user_id] || "руководитель";
  if (result.delivery_status === "queued") return `Преемник: ${successor}. Передача открытых сделок и задач поставлена в очередь.`;
  if (result.delivery_status === "delivered") return `Преемник: ${successor}. Событие для передачи открытых сделок и задач отправлено.`;
  return `Преемник: ${successor}. Проверьте назначение открытых сделок и задач.`;
}

function DeletedEmployees({ onChanged }) {
  const archive = useApiResource("/api/users/deleted");
  const { pending, error, submit } = useSubmit();
  const [sort, setSort] = useState(null);
  useEffect(() => {
    const timer = window.setInterval(archive.reload, 60_000);
    return () => window.clearInterval(timer);
  }, [archive.reload]);

  const employees = archive.data?.items || [];
  const orderedEmployees = sort ? [...employees].sort((a, b) => {
    const { column, direction } = sort;
    const order = column === "full_name" ? compareEmployeeText(a[column], b[column])
      : Date.parse(a[column]) - Date.parse(b[column]);
    return direction === "asc" ? order : -order;
  }) : employees;
  return (
    <div className="form-stack">
      <p className="muted">Сотрудника можно восстановить в течение семи дней. После восстановления роли и отделы нужно назначить заново.</p>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {employees.length ? (
        <div className="panel app-table">
          {archive.error && <RequestState request={archive} />}
          <table className="data-table">
            <thead>
              <tr>
                {ARCHIVE_COLUMNS.map(([column, label]) => (
                  <SortableHeader key={column} column={column} sortBy={sort?.column} direction={sort?.direction}
                    onSort={(key, direction) => setSort({ column: key, direction })}>{label}</SortableHeader>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {orderedEmployees.map((user) => (
                <tr key={user.user_id}>
                  <td>{user.full_name}<div className="muted">{user.email}</div></td>
                  <td>{formatDateTime(user.deleted_at)}</td>
                  <td>{formatDateTime(user.expires_at)}</td>
                  <td>
                    <button type="button" className="btn btn-sm" disabled={pending}
                      onClick={() => submit(async () => {
                        await api(`/api/users/${user.user_id}/restore`, { method: "POST" });
                        archive.reload();
                        onChanged();
                        toast("Сотрудник восстановлен");
                      })}>Восстановить</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="panel panel-pad"><RequestState request={archive} empty="Архив пуст" /></div>}
    </div>
  );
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
  const [sort, setSort] = useState(null);
  const [inviting, setInviting] = useState(false);
  const [assignmentUser, setAssignmentUser] = useState(null);
  const [companyEditor, setCompanyEditor] = useState(false);
  const [departmentEditor, setDepartmentEditor] = useState(null);
  const [departmentWizard, setDepartmentWizard] = useState(null);
  const [membersDepartmentId, setMembersDepartmentId] = useState(null);
  const [employeeToDelete, setEmployeeToDelete] = useState(null);
  const usersById = Object.fromEntries(users.map((user) => [user.user_id, user.full_name]));
  const selectedTab = tab === "deleted" ? "employees" : tab;
  const term = search.trim().toLocaleLowerCase("ru");
  const departmentFilterIds = departmentId
    ? new Set(getDepartmentGroups(departmentId, departments, users, directorUserId).allMembers.map((user) => user.user_id))
    : null;
  const visibleUsers = users.filter((user) => (
    (!departmentFilterIds || departmentFilterIds.has(user.user_id))
    && `${user.full_name} ${user.email}`.toLocaleLowerCase("ru").includes(term)
  ));
  if (sort) {
    const sortValue = EMPLOYEE_COLUMNS[sort.column][1];
    const direction = sort.direction === "desc" ? -1 : 1;
    visibleUsers.sort((a, b) => {
      const first = sortValue(a);
      const second = sortValue(b);
      if (!first || !second) return Number(!first) - Number(!second);
      return direction * compareEmployeeText(first, second);
    });
  }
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
          <button type="button" className={`tab-pill ${selectedTab === id ? "active" : ""}`} key={id}
            aria-current={selectedTab === id ? "page" : undefined}
            onClick={() => { setMembersDepartmentId(null); onTabChange(id); }}>{label}</button>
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

      {tab === "deleted" && canManage && (
        <>
          <div className="page-head">
            <h2>Архив удалённых</h2>
            <button type="button" className="btn btn-sm" onClick={() => onTabChange("employees", departmentId)}>К списку сотрудников</button>
          </div>
          <DeletedEmployees onChanged={() => {
            usersRequest.reload();
            rolesRequest.reload();
            departmentsRequest.reload();
            companyRequest.reload();
          }} />
        </>
      )}

      {tab === "employees" && <>
        <div className="company-filters">
          <SearchInput aria-label="Найти сотрудника"
            value={search} onChange={(event) => setSearch(event.target.value)} />
          <select className="select" aria-label="Фильтр по отделу" value={departmentId}
            onChange={(event) => onTabChange("employees", event.target.value)}>
            <option value="">Все отделы</option>
            {departments.map((department) => <option key={department.department_id} value={department.department_id}>{department.name}</option>)}
          </select>
          {canManage && (
            <button type="button" className="btn btn-sm push-end" onClick={() => onTabChange("deleted", departmentId)}>
              Архив удалённых
            </button>
          )}
        </div>
        <div className="panel app-table">
          <table className="data-table">
            <thead>
              <tr>
                {EMPLOYEE_COLUMNS.map(([label], index) => (
                  <SortableHeader key={label} column={index} sortBy={sort?.column} direction={sort?.direction}
                    onSort={(column, direction) => setSort({ column, direction })}>
                    {label}
                  </SortableHeader>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((user) => (
                <tr key={user.user_id}>
                  <td><div className="company-person">
                    <EmployeeLink user={user} variant="avatar" size={34} />
                    <div><strong><EmployeeLink user={user} variant="name" /></strong><div className="muted">{user.email}</div></div>
                  </div></td>
                  <td>{employeeRoles(user) || "—"}</td>
                  <td>{employeeDepartments(user) || "—"}</td>
                  <td><span className={`badge ${user.is_active ? "badge-success" : "badge-danger"}`}>{employeeStatus(user)}</span></td>
                  <td>{canManage && <div className="form-actions company-person-actions">
                    {user.is_active && <button className="btn btn-sm" disabled={!catalogReady} onClick={() => setAssignmentUser(user)}>Назначения</button>}
                    {user.user_id !== currentUserId && (
                      <button className="btn btn-danger btn-sm" onClick={() => setEmployeeToDelete(user)}>Удалить</button>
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
      {employeeToDelete && <ConfirmAction title="Удаление сотрудника" buttonLabel="Удалить"
        onClose={() => setEmployeeToDelete(null)} onConfirm={async () => {
          const result = await api(`/api/users/${employeeToDelete.user_id}`, { method: "DELETE" });
          usersRequest.reload();
          rolesRequest.reload();
          toast(result.delivery_status === "skipped" ? "Сотрудник удалён" : `Сотрудник удалён. ${handoverMessage(result, usersById)}`);
        }}>
        <p>{employeeToDelete.full_name} переместится в архив на семь дней. Доступ к CRM закроется сразу.</p>
        {employeeToDelete.is_active && <p>Система попробует передать открытые сделки и задачи преемнику.</p>}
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
