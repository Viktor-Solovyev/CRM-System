import { useLayoutEffect, useRef } from "react";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import RequestState from "../../components/RequestState/RequestState";

const employeeCount = new Intl.PluralRules("ru");
const employeeForms = { one: "сотрудник", few: "сотрудника", many: "сотрудников", other: "сотрудника" };

function buildTree(departments) {
  const byId = new Set(departments.map((department) => department.department_id));
  const byParent = Map.groupBy(departments, (department) => byId.has(department.parent_id) ? department.parent_id : null);
  const seen = new Set();
  function branch(department) {
    if (seen.has(department.department_id)) return [];
    seen.add(department.department_id);
    return [{ department, children: (byParent.get(department.department_id) || []).flatMap(branch) }];
  }
  return [...(byParent.get(null) || []).flatMap(branch), ...departments.flatMap(branch)];
}

function OrgCard({ title, head, employees, onView, onEdit, root = false }) {
  const count = employees.length;
  return (
    <article className={`org-card ${root ? "org-card-root" : ""}`} aria-label={title}>
      <header className="org-card-head">
        <Icon name={root ? "building" : "users"} size={17} />
        <h2>{title}</h2>
        {onEdit && <button type="button" className="btn btn-ghost btn-icon btn-sm"
          aria-label={`Редактировать отдел ${title}`} title="Редактировать отдел" onClick={onEdit}>
          <Icon name="settings" size={16} />
        </button>}
      </header>
      {!root && <div className="org-card-lead">
        {head && <Avatar name={head.full_name} src={head.avatar} size={27} />}
        <div>
          <span className="muted">Руководитель</span>
          <strong>{head?.full_name || "Не назначен"}</strong>
        </div>
      </div>}
      <button type="button" className="org-card-members" aria-label={`Сотрудники · ${title}`} onClick={onView}>
        {count > 0 && (
          <span className="org-avatars" aria-hidden="true">
            {employees.slice(0, 3).map((user) => (
              <Avatar key={user.user_id} name={user.full_name} src={user.avatar} size={25} />
            ))}
          </span>
        )}
        <span className="org-member-count">{count} {employeeForms[employeeCount.select(count)]}</span>
        <Icon name="chevronRight" size={14} />
      </button>
    </article>
  );
}

export default function CompanyStructure({ usersRequest, departmentsRequest, onView, onEdit }) {
  const canvas = useRef(null);
  const ready = Boolean(usersRequest.data && departmentsRequest.data);
  const departments = departmentsRequest.data?.items || [];
  const users = (usersRequest.data?.items || []).filter((user) => user.is_active !== false);
  const people = new Map(users.map((user) => [user.user_id, user]));
  const members = new Map();

  useLayoutEffect(() => {
    if (ready) {
      const chart = canvas.current;
      chart.scrollLeft = (chart.scrollWidth - chart.clientWidth) / 2;
    }
  }, [ready]);

  for (const user of users) {
    for (const id of user.department_ids || user.departments?.map((department) => department.department_id) || []) {
      if (!members.has(id)) members.set(id, []);
      members.get(id).push(user);
    }
  }

  function renderBranches(nodes) {
    if (!nodes.length) return null;
    return (
      <ul className="org-branches">
        {nodes.map(({ department, children }) => (
          <li className="org-branch" key={department.department_id}>
            <OrgCard title={department.name} head={people.get(department.head_user_id)}
              employees={members.get(department.department_id) || []}
              onView={() => onView(department.department_id)} onEdit={onEdit && (() => onEdit(department))} />
            {renderBranches(children)}
          </li>
        ))}
      </ul>
    );
  }

  if (!ready) {
    return <div className="panel panel-pad form-stack">
      <RequestState request={usersRequest} />
      <RequestState request={departmentsRequest} />
    </div>;
  }
  return (
    <section className="panel org-canvas" aria-label="Дерево отделов" ref={canvas}>
      <div className="org-chart">
        <OrgCard title="Компания" employees={users} onView={() => onView("")} root />
        {renderBranches(buildTree(departments))}
      </div>
      {!departments.length && <p className="org-empty muted">Отделов пока нет</p>}
      {departmentsRequest.error && <RequestState request={departmentsRequest} />}
      {usersRequest.error && <RequestState request={usersRequest} />}
    </section>
  );
}
