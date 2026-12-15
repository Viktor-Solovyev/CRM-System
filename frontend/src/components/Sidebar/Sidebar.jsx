import { useId, useState } from "react";
import { can } from "../../api/client";
import { messengerSections } from "../../pages/Messenger/sections";
import Avatar from "../Avatar/Avatar";
import Icon from "../Icon/Icon";
import "./Sidebar.css";

export function BrandMark({ size = 30 }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size * 0.6} height={size * 0.6} fill="none" aria-hidden="true">
        <rect x="3" y="4" width="5" height="16" rx="1.5" fill="currentColor" />
        <rect x="10" y="4" width="5" height="10" rx="1.5" fill="currentColor" opacity="0.7" />
        <rect x="17" y="4" width="4" height="6" rx="1.5" fill="currentColor" opacity="0.45" />
      </svg>
    </span>
  );
}

function NavItem({ active, label, icon, onClick, collapsed, sub = false, group, children }) {
  return (
    <button
      type="button"
      className={`nav-item ${sub ? "nav-subitem" : ""} ${active ? "active" : ""}`}
      onClick={onClick}
      title={collapsed ? label : undefined}
      aria-label={label}
      aria-current={active && !group ? "page" : undefined}
      aria-expanded={group?.expanded}
      aria-controls={group?.id}
    >
      {icon}
      {!collapsed && <span className="nav-label">{label}</span>}
      {!collapsed && children}
    </button>
  );
}

function NavGroup({ active, label, icon, collapsed, onOpen, startExpanded = false, children }) {
  const listId = useId();
  const [toggled, setToggled] = useState(null);
  const expanded = toggled ?? (active || startExpanded);
  return (
    <div className="nav-group">
      <NavItem active={active} label={label} icon={<Icon name={icon} />} collapsed={collapsed}
        onClick={collapsed ? onOpen : () => setToggled(!expanded)}
        group={collapsed ? {} : { expanded, id: listId }}>
        <Icon name={expanded ? "chevronDown" : "chevronRight"} size={14} />
      </NavItem>
      {!collapsed && <div className="nav-sublist" id={listId} hidden={!expanded}>{children}</div>}
    </div>
  );
}

export default function Sidebar({
  collapsed,
  onToggle,
  currentRoute,
  onNavigate,
  pipelines,
  selectedPipelineId,
  onSelectPipeline,
  messengerSection,
  onSelectMessenger,
  currentUser,
}) {
  const canSeePipelines = can(currentUser, "pipelines.view");
  const canSeeDeals = canSeePipelines || can(currentUser, "deals.work_own") || can(currentUser, "deals.view_department") || can(currentUser, "deals.view_subdepartments") || can(currentUser, "deals.view_all");
  const canSeeContacts = can(currentUser, "contacts.view");
  const groups = messengerSections(currentUser);

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="sidebar-top">
        {!collapsed && (
          <div className="brand">
            <BrandMark />
            <span className="brand-name">CRM-System</span>
          </div>
        )}
        <button
          className="btn btn-ghost btn-icon btn-sm"
          onClick={onToggle}
          aria-label={collapsed ? "Развернуть меню" : "Свернуть меню"}
        >
          <Icon name="sidebar" size={17} />
        </button>
      </div>

      <nav className="sidebar-nav" aria-label="Главное меню">
        <NavItem active={currentRoute === "company"} label="Компания" icon={<Icon name="users" />}
          onClick={() => onNavigate("company")} collapsed={collapsed} />
        <NavGroup active={currentRoute === "messenger"} label="Мессенджер" icon="chat"
          collapsed={collapsed} onOpen={() => onSelectMessenger(messengerSection)}>
          {groups.map(({ id, title }) => (
            <NavItem key={id} sub active={currentRoute === "messenger" && messengerSection === id}
              label={title} onClick={() => onSelectMessenger(id)} />
          ))}
        </NavGroup>
        <hr className="divider nav-divider" />

        <NavGroup active={currentRoute.startsWith("tasks-")} label="Задачи" icon="tasks"
          collapsed={collapsed} startExpanded onOpen={() => onNavigate("tasks-my")}>
          <NavItem sub active={currentRoute === "tasks-my"} label="Мои задачи" onClick={() => onNavigate("tasks-my")} />
          {can(currentUser, "boards.view") && (
            <NavItem sub active={currentRoute === "tasks-boards"} label="Общие задачи" onClick={() => onNavigate("tasks-boards")} />
          )}
          {can(currentUser, "tasks.work_own") && (
            <NavItem sub active={currentRoute === "tasks-new"} label="Создать задачу" onClick={() => onNavigate("tasks-new")} />
          )}
        </NavGroup>

        {canSeeDeals && (
          <>
            {canSeePipelines && (
              <NavGroup active={currentRoute === "deals"} label="Воронки сделок" icon="deals"
                collapsed={collapsed} onOpen={() => onNavigate("deals")}>
                {pipelines.map((pipeline) => (
                  <NavItem key={pipeline.pipeline_id} sub
                    active={currentRoute === "deals" && selectedPipelineId === pipeline.pipeline_id}
                    label={pipeline.name} icon={<span className="pipeline-dot">{pipeline.name.charAt(0).toUpperCase()}</span>}
                    onClick={() => onSelectPipeline(pipeline.pipeline_id)} />
                ))}
                {!pipelines.length && <NavItem sub label="Открыть воронки" onClick={() => onNavigate("deals")} />}
              </NavGroup>
            )}
            <NavItem active={currentRoute === "all-deals"} label="Все сделки" icon={<Icon name="list" />}
              onClick={() => onNavigate("all-deals")} collapsed={collapsed} />
          </>
        )}
        {canSeeContacts && (
          <>
            <NavItem active={currentRoute === "contacts"} label="Клиенты" icon={<Icon name="contacts" />}
              onClick={() => onNavigate("contacts")} collapsed={collapsed} />
            <NavItem active={currentRoute === "companies"} label="Организации" icon={<Icon name="building" />}
              onClick={() => onNavigate("companies")} collapsed={collapsed} />
          </>
        )}
      </nav>

      <div className="sidebar-bottom">
        <NavItem active={currentRoute === "profile"} label={currentUser.full_name}
          icon={<Avatar name={currentUser.full_name} src={currentUser.avatar} size={26} />}
          onClick={() => onNavigate("profile")} collapsed={collapsed} />
      </div>
    </aside>
  );
}
