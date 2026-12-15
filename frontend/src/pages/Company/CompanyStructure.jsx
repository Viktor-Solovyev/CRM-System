import { useLayoutEffect, useRef, useState } from "react";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import RequestState from "../../components/RequestState/RequestState";
import { getDepartmentGroups } from "./orgHierarchy";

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

function OrgCard({
  title, head, leadLabel = "Руководитель", unitType = "department", description = "",
  employees, onView, onEdit, onAdd, root = false,
}) {
  const count = employees.length;
  return (
    <div className="org-card-wrap">
      <article className={`org-card ${root ? "org-card-root" : ""}`} aria-label={title} title={description || undefined}>
        <header className="org-card-head">
          <Icon name={root ? "building" : (unitType === "team" ? "target" : "users")} size={17} />
          <h2>{title}</h2>
          {unitType === "team" && !root && <span className="badge badge-accent org-team-badge">Команда</span>}
          {onEdit && <button type="button" className="btn btn-ghost btn-icon btn-sm"
            aria-label={root ? "Редактировать компанию" : `Редактировать отдел ${title}`}
            title={root ? "Назначить директора" : "Редактировать отдел"} onClick={onEdit}>
            <Icon name="settings" size={16} />
          </button>}
        </header>
        <div className="org-card-lead">
          {head && <Avatar name={head.full_name} src={head.avatar} size={27} />}
          <div>
            <span className="muted">{leadLabel}</span>
            <strong>{head?.full_name || "Не назначен"}</strong>
          </div>
        </div>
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
      {onAdd && (
        <button
          type="button"
          className="org-add-btn"
          aria-label={root ? "Добавить в компанию" : `Добавить в отдел ${title}`}
          title="Добавить отдел или команду"
          onClick={onAdd}
        >
          <Icon name="plus" size={14} />
        </button>
      )}
    </div>
  );
}

export default function CompanyStructure({
  usersRequest, departmentsRequest, directorUserId = null, onView, onEdit, onEditCompany, onAdd,
}) {
  const canvas = useRef(null);
  const chart = useRef(null);
  const drag = useRef(null);
  const [panning, setPanning] = useState(false);
  const ready = Boolean(usersRequest.data && departmentsRequest.data);
  const departments = departmentsRequest.data?.items || [];
  const users = (usersRequest.data?.items || []).filter((user) => user.is_active !== false);

  useLayoutEffect(() => {
    if (ready) {
      const viewport = canvas.current;
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
      viewport.scrollTop = chart.current.offsetTop;
    }
  }, [ready]);

  function startPan(event) {
    if (event.pointerType !== "mouse" || event.button !== 0
      || !event.target.closest(".org-board") || event.target.closest(".org-card, button, a")) return;

    const viewport = event.currentTarget;
    event.preventDefault();
    viewport.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    };
    setPanning(true);
  }

  function movePan(event) {
    const start = drag.current;
    if (start?.pointerId !== event.pointerId) return;
    const viewport = event.currentTarget;
    viewport.scrollLeft = start.left + start.x - event.clientX;
    viewport.scrollTop = start.top + start.y - event.clientY;
  }

  function stopPan(event) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
  }

  const rootGroup = getDepartmentGroups("", departments, users, directorUserId);

  function renderBranches(nodes) {
    if (!nodes.length) return null;
    return (
      <ul className="org-branches">
        {nodes.map(({ department, children }) => {
          const group = getDepartmentGroups(department.department_id, departments, users, directorUserId);
          return (
            <li className="org-branch" key={department.department_id}>
              <OrgCard title={department.name} head={group.leader} leadLabel={group.leaderLabel}
                unitType={department.unit_type || "department"} description={department.description || ""}
                employees={group.allMembers}
                onView={() => onView(department.department_id)}
                onEdit={onEdit && (() => onEdit(department))}
                onAdd={onAdd && (() => onAdd(department.department_id))} />
              {renderBranches(children)}
            </li>
          );
        })}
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
    <section className={`panel org-canvas${panning ? " is-panning" : ""}`} aria-label="Дерево отделов" tabIndex={0} ref={canvas}
      onPointerDown={startPan} onPointerMove={movePan} onPointerUp={stopPan}
      onPointerCancel={stopPan} onLostPointerCapture={stopPan}>
      <div className="org-board">
        <div className="org-chart" ref={chart}>
          <OrgCard title="Компания" head={rootGroup.leader} leadLabel={rootGroup.leaderLabel}
            employees={rootGroup.allMembers} onView={() => onView("")} onEdit={onEditCompany}
            onAdd={onAdd && (() => onAdd(null))} root />
          {renderBranches(buildTree(departments))}
          {!departments.length && <p className="org-empty muted">Отделов пока нет</p>}
          {departmentsRequest.error && <RequestState request={departmentsRequest} />}
          {usersRequest.error && <RequestState request={usersRequest} />}
        </div>
      </div>
    </section>
  );
}
