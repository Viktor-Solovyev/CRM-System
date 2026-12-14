import { useState } from "react";
import { can } from "../../api/client";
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

export default function Sidebar({
  collapsed,
  onToggle,
  currentRoute,
  onNavigate,
  pipelines,
  selectedPipelineId,
  onSelectPipeline,
  currentUser,
}) {
  const [tasksExpanded, setTasksExpanded] = useState(true);

  const navItem = (active, label, icon, onClick, extra = null, sub = false) => (
    <button
      key={label}
      className={`nav-item ${sub ? "nav-subitem" : ""} ${active ? "active" : ""}`}
      onClick={onClick}
      title={collapsed ? label : undefined}
      aria-label={label}
      aria-current={active ? "page" : undefined}
    >
      {icon}
      {!collapsed && <span className="nav-label">{label}</span>}
      {!collapsed && extra}
    </button>
  );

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

      <nav className="sidebar-nav">
        {can(currentUser, "deals.view") && navItem(currentRoute === "deals", "Воронки сделок", <Icon name="deals" />, () => onNavigate("deals"))}
        {can(currentUser, "deals.view") && navItem(currentRoute === "all-deals", "Все сделки", <Icon name="list" />, () => onNavigate("all-deals"))}

        {/* Вкладка Задачи раскрывается в подвкладки */}
        {can(currentUser, "tasks.view") && navItem(
          currentRoute.startsWith("tasks"),
          "Задачи",
          <Icon name="tasks" />,
          () => {
            if (collapsed) {
              onNavigate("tasks-my");
            } else {
              setTasksExpanded((v) => !v);
            }
          },
          <Icon name={tasksExpanded ? "chevronDown" : "chevronRight"} size={14} />,
        )}
        {can(currentUser, "tasks.view") && !collapsed && tasksExpanded && (
          <div className="nav-sublist">
            {navItem(currentRoute === "tasks-my", "Мои задачи", null, () => onNavigate("tasks-my"), null, true)}
            {navItem(currentRoute === "tasks-boards", "Общие задачи", null, () => onNavigate("tasks-boards"), null, true)}
            {can(currentUser, "tasks.create") && navItem(currentRoute === "tasks-new", "Создать задачу", null, () => onNavigate("tasks-new"), null, true)}
          </div>
        )}

        {can(currentUser, "contacts.view") && navItem(currentRoute === "contacts", "Клиенты", <Icon name="contacts" />, () => onNavigate("contacts"))}
        {can(currentUser, "contacts.view") && navItem(currentRoute === "companies", "Организации", <Icon name="building" />, () => onNavigate("companies"))}
        {navItem(currentRoute === "company", "Компания", <Icon name="users" />, () => onNavigate("company"))}

        {pipelines.length > 0 && (
          <>
            {!collapsed && <div className="nav-section">Воронки</div>}
            {collapsed && <hr className="divider nav-divider" />}
            {pipelines.map((p) =>
              navItem(
                currentRoute === "deals" && selectedPipelineId === p.pipeline_id,
                p.name,
                <span className="pipeline-dot">{p.name.charAt(0).toUpperCase()}</span>,
                () => onSelectPipeline(p.pipeline_id),
              ),
            )}
          </>
        )}
      </nav>

      <div className="sidebar-bottom">
        {navItem(
          currentRoute === "profile",
          currentUser.full_name,
          <Avatar name={currentUser.full_name} src={currentUser.avatar} size={26} />,
          () => onNavigate("profile"),
        )}
      </div>
    </aside>
  );
}
