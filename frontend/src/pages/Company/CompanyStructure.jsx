import { useLayoutEffect, useRef, useState } from "react";
import { EmployeeLink } from "../Profile/EmployeeCard";
import Icon from "../../components/Icon/Icon";
import RequestState from "../../components/RequestState/RequestState";
import { getDepartmentGroups } from "./orgHierarchy";

const employeeCount = new Intl.PluralRules("ru");
const employeeForms = { one: "сотрудник", few: "сотрудника", many: "сотрудников", other: "сотрудника" };
const MIN_ZOOM = 50;
const MAX_ZOOM = 150;
const DEFAULT_ZOOM = 100;
const ZOOM_STEP = 10;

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
  employees, onView, onEdit, onAdd, cardRef, root = false,
}) {
  const count = employees.length;
  const kind = root ? "root" : unitType === "team" ? "team" : "department";
  return (
    <div className="org-card-wrap">
      <article className={`org-card org-card-${kind}`} aria-label={title} title={description || undefined} ref={cardRef}>
        <header className="org-card-head">
          <Icon name={root ? "building" : (unitType === "team" ? "target" : "users")} size={17} />
          <h2>{title}</h2>
          {kind === "team" && <span className="badge org-team-badge">Команда</span>}
          {onEdit && <button type="button" className="btn btn-ghost btn-icon btn-sm"
            aria-label={root ? "Редактировать компанию" : `Редактировать отдел ${title}`}
            title={root ? "Назначить директора" : "Редактировать отдел"} onClick={onEdit}>
            <Icon name="settings" size={16} />
          </button>}
        </header>
        <div className="org-card-lead">
          {head && <EmployeeLink user={head} variant="avatar" size={27} />}
          <div>
            <span className="muted">{leadLabel}</span>
            <strong>{head ? <EmployeeLink user={head} variant="name" /> : "Не назначен"}</strong>
          </div>
        </div>
        <div className="org-card-footer">
          {count > 0 && (
            <span className="org-avatars">
              {employees.slice(0, 3).map((user) => (
                <EmployeeLink key={user.user_id} user={user} variant="avatar" size={22} />
              ))}
            </span>
          )}
          <button type="button" className="org-card-members" aria-label={`Сотрудники · ${title}`} onClick={onView}>
            <span className="org-member-count">{count} {employeeForms[employeeCount.select(count)]}</span>
            <Icon name="chevronRight" size={14} />
          </button>
        </div>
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
  const rootCard = useRef(null);
  const drag = useRef(null);
  const zoomAnchor = useRef(null);
  const [panning, setPanning] = useState(false);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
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

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    if (!anchor || !ready) return;
    zoomAnchor.current = null;
    const root = rootCard.current.getBoundingClientRect();
    canvas.current.scrollBy({
      left: root.left + anchor.x * zoom - anchor.centerX,
      top: root.top + anchor.y * zoom - anchor.centerY,
      behavior: "instant",
    });
  }, [ready, zoom]);

  function changeZoom(next) {
    if (next === zoom) return;
    const viewport = canvas.current.getBoundingClientRect();
    const root = rootCard.current.getBoundingClientRect();
    const centerX = viewport.left + canvas.current.clientWidth / 2;
    const centerY = viewport.top + canvas.current.clientHeight / 2;
    zoomAnchor.current = { centerX, centerY, x: (centerX - root.left) / zoom, y: (centerY - root.top) / zoom };
    setZoom(next);
  }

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
    <div className="org-structure">
      <section className={`panel org-canvas${panning ? " is-panning" : ""}`} aria-label="Дерево отделов" tabIndex={0} ref={canvas}
        onPointerDown={startPan} onPointerMove={movePan} onPointerUp={stopPan}
        onPointerCancel={stopPan} onLostPointerCapture={stopPan}>
        <div className="org-board" style={{ zoom: zoom / DEFAULT_ZOOM }}>
          <div className="org-chart" ref={chart}>
            <OrgCard title="Компания" head={rootGroup.leader} leadLabel={rootGroup.leaderLabel}
              employees={rootGroup.allMembers} onView={() => onView("")} onEdit={onEditCompany}
              onAdd={onAdd && (() => onAdd(null))} cardRef={rootCard} root />
            {renderBranches(buildTree(departments))}
            {!departments.length && <p className="org-empty muted">Отделов пока нет</p>}
            {departmentsRequest.error && <RequestState request={departmentsRequest} />}
            {usersRequest.error && <RequestState request={usersRequest} />}
          </div>
        </div>
      </section>
      <div className="org-zoom" role="group" aria-label="Масштаб схемы">
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Уменьшить масштаб"
          disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(zoom - ZOOM_STEP)}>
          <Icon name="minus" size={16} />
        </button>
        <button type="button" className="btn btn-ghost org-zoom-value" title="Сбросить масштаб"
          aria-label={`Масштаб ${zoom}%. Сбросить до 100%`} onClick={() => changeZoom(DEFAULT_ZOOM)}>{zoom}%</button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Увеличить масштаб"
          disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(zoom + ZOOM_STEP)}>
          <Icon name="plus" size={16} />
        </button>
      </div>
    </div>
  );
}
