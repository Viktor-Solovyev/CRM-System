import { useCallback, useEffect, useState } from "react";
import { api, can, clearToken, getToken } from "./api/client";
import Icon from "./components/Icon/Icon";
import Notifications from "./components/Notifications/Notifications";
import RequestState from "./components/RequestState/RequestState";
import Sidebar from "./components/Sidebar/Sidebar";
import Toaster from "./components/Toaster/Toaster";
import { useApiResource } from "./hooks/useApiResource";
import { useLocation } from "./hooks/useLocation";
import Auth from "./pages/Auth/Auth";
import Companies from "./pages/Companies/Companies";
import Company from "./pages/Company/Company";
import Contacts from "./pages/Contacts/Contacts";
import AllDeals from "./pages/Deals/AllDeals";
import DealDetails from "./pages/Deals/DealDetails";
import DealsBoard from "./pages/Deals/DealsBoard";
import Messenger from "./pages/Messenger/Messenger";
import { messengerSections } from "./pages/Messenger/sections";
import Profile from "./pages/Profile/Profile";
import { EmployeeCardProvider } from "./pages/Profile/EmployeeCard";
import Tasks from "./pages/Tasks/Tasks";
import { toast } from "./utils/toast";
import "./App.css";

const ROUTES = {
  deals: ["/deals", "Воронки сделок"],
  "all-deals": ["/deals/all", "Сделки"],
  "tasks-my": ["/tasks/my", "Задачи / Мои задачи"],
  "tasks-boards": ["/tasks/boards", "Задачи / Доски"],
  "tasks-employees": ["/tasks/employees", "Задачи / Сотрудники"],
  "tasks-new-board": ["/tasks/boards/new", "Задачи / Создать доску"],
  "tasks-new": ["/tasks/new", "Задачи / Создать задачу"],
  contacts: ["/contacts", "Клиенты"],
  companies: ["/companies", "Организации"],
  company: ["/company", "Компания"],
  messenger: ["/messenger", "Мессенджер"],
  profile: ["/profile", "Профиль"],
};

function routeFor(path) {
  if (path === "/tasks/boards/new") return "tasks-new-board";
  if (path.startsWith("/tasks/boards")) return "tasks-boards";
  if (path.startsWith("/tasks/employees")) return "tasks-employees";
  if (path === "/tasks/new") return "tasks-new";
  if (path === "/tasks") return "tasks-my";
  if (/^\/messenger(?:\/[^/]+)?\/?$/.test(path)) return "messenger";
  return Object.keys(ROUTES).find((id) => ROUTES[id][0] === path) || "deals";
}

function readPathID(pathname, regex) {
  try {
    return decodeURIComponent(pathname.match(regex)?.[1] || "");
  } catch {
    return "";
  }
}

export default function App() {
  const { pathname, search, state, navigate } = useLocation();
  const inviteToken = readPathID(pathname, /^\/invite\/([^/]+)\/?$/);
  const dealId = /^\/deals\/all\/?$/.test(pathname) ? "" : readPathID(pathname, /^\/deals\/([^/]+)\/?$/);
  const parentPath = dealId && state?.dealOrigin ? state.dealOrigin : pathname;
  const parentQuery = dealId && state?.dealOrigin ? state.dealSearch || "" : search;
  const route = routeFor(parentPath);
  const query = new URLSearchParams(parentQuery);
  const boardId = route === "tasks-boards" ? readPathID(parentPath, /^\/tasks\/boards\/([^/]+)\/?$/) : "";

  const [theme, setTheme] = useState(() => localStorage.getItem("crm_theme") || "dark");
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 900);
  const [currentUser, setCurrentUser] = useState(null);
  const [booting, setBooting] = useState(() => Boolean(getToken() && !inviteToken));
  const [dealRevision, setDealRevision] = useState(0);
  const [assignmentsRevision, setAssignmentsRevision] = useState(0);
  const [activeBoardMeta, setActiveBoardMeta] = useState(null);
  const pipelinesRequest = useApiResource(can(currentUser, "pipelines.view") ? "/api/pipelines" : null);
  const pipelines = pipelinesRequest.data?.items || [];
  const selectedPipelineId = query.get("pipeline") || pipelines[0]?.pipeline_id || "";
  const chatSections = messengerSections(currentUser);
  const chatSectionId = readPathID(parentPath, /^\/messenger\/([^/]+)\/?$/);
  const chatSection = chatSections.find(({ id }) => id === chatSectionId) || chatSections[0];
  const requestedCompanyTab = query.get("tab");
  const companyTab = ["employees", "roles"].includes(requestedCompanyTab)
    || (requestedCompanyTab === "deleted" && can(currentUser, "org.manage")) ? requestedCompanyTab : "structure";

  useEffect(() => {
    document.body.classList.toggle("light-theme", theme === "light");
    localStorage.setItem("crm_theme", theme);
  }, [theme]);

  useEffect(() => {
    const controller = new AbortController();
    if (!getToken() || inviteToken) {
      return () => controller.abort();
    }
    api("/api/auth/me", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setCurrentUser(data.user); })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.status === 401 || error.status === 403) clearToken();
        else toast(error.message, "error");
      })
      .finally(() => { if (!controller.signal.aborted) setBooting(false); });
    return () => controller.abort();
  }, [inviteToken]);

  useEffect(() => {
    if (!booting && (pathname === "/" || (currentUser && pathname === "/login"))) {
      navigate(currentUser ? "/deals" : "/login", { replace: true });
    }
  }, [booting, pathname, navigate, currentUser]);

  const handleLoginSuccess = useCallback((user) => {
    setCurrentUser(user);
    setBooting(false);
    if (inviteToken || pathname === "/login" || pathname === "/") navigate("/deals", { replace: true });
  }, [inviteToken, navigate, pathname]);

  async function handleLogout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* локальный выход доступен при потере соединения */
    }
    clearToken();
    setCurrentUser(null);
    navigate("/login", { replace: true });
    toast("Вы вышли из системы");
  }

  function changeQuery(changes, { replace = true } = {}) {
    const params = new URLSearchParams(parentQuery);
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    const suffix = params.size ? `?${params}` : "";
    navigate(`${parentPath}${suffix}`, { replace });
  }

  function openDeal(id, tab = "details") {
    const params = new URLSearchParams(tab === "chat" ? { tab } : {});
    const suffix = params.size ? `?${params}` : "";
    navigate(`/deals/${encodeURIComponent(id)}${suffix}`, {
      state: { dealOrigin: parentPath, dealSearch: parentQuery, fromApp: true },
    });
  }

  function openMessenger(section = "direct", chatId = "", personId = "") {
    const params = new URLSearchParams();
    if (chatId) params.set("chat", chatId);
    if (personId) params.set("person", personId);
    navigate(`/messenger/${section}${params.size ? `?${params}` : ""}`);
  }

  function openNotification({ entity_type: type, entity_id: id, room_kind: kind }) {
    if (type === "room") openMessenger(kind === "group" ? "group" : "direct", id);
    else if (type === "deal" && (can(currentUser, "pipelines.view") || can(currentUser, "deals.work_own") || can(currentUser, "deals.view_department"))) openDeal(id, "chat");
    else if (type === "board") navigate("/tasks/boards");
    else if (type === "task") {
      navigate(`/tasks/my?task=${encodeURIComponent(id)}&tab=chat`);
    } else {
      toast("У вас нет доступа к этой карточке", "error");
    }
  }

  const showRoute = (routeId) => navigate(ROUTES[routeId][0]);
  const toggleTheme = () => setTheme((value) => value === "dark" ? "light" : "dark");

  function handleAssignmentsChanged(updated) {
    setAssignmentsRevision((revision) => revision + 1);
    setCurrentUser((user) => user?.user_id === updated.user_id ? { ...user, ...updated } : user);
  }

  if (booting && !inviteToken) {
    return <div className="auth-page"><div className="muted" role="status">Загрузка CRM…</div><Toaster /></div>;
  }
  if (!currentUser || inviteToken) {
    return <><Auth key={inviteToken || "login"} inviteToken={inviteToken} onLoginSuccess={handleLoginSuccess} /><Toaster /></>;
  }

  return (
    <EmployeeCardProvider canManage={can(currentUser, "org.manage")} onAssignmentsChanged={handleAssignmentsChanged}>
    <div className="app-shell">
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed((value) => !value)}
        currentRoute={route}
        onNavigate={showRoute}
        pipelines={pipelines}
        selectedPipelineId={selectedPipelineId}
        onSelectPipeline={(id) => navigate(`/deals?pipeline=${encodeURIComponent(id)}`)}
        currentUser={currentUser}
      />
      <div className="app-main">
        <header className="app-header">
          <div className="crumbs">
            {route === "tasks-boards" && boardId ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm crumb-back"
                  onClick={() => {
                    if (state?.fromBoardOrigin) navigate(state.fromBoardOrigin);
                    else if (window.history.length > 1) window.history.back();
                    else navigate("/tasks/boards");
                  }}
                  title="Вернуться на предыдущий экран"
                  aria-label="Вернуться назад"
                >
                  <Icon name="chevronLeft" size={15} />
                  <span>Назад</span>
                </button>
                <span className="crumb-sep">/</span>
                <button type="button" className="crumb-link" onClick={() => navigate("/tasks/boards")}>
                  Задачи / Доски
                </button>
                <span className="crumb-sep">/</span>
                <span className="crumb-current">
                  {activeBoardMeta?.board_id === boardId ? activeBoardMeta.name : "Доска"}
                </span>
              </>
            ) : (
              <span className="crumb-current">{ROUTES[route][1]}</span>
            )}
          </div>
          <div className="header-actions">
            <Notifications key={currentUser.user_id} onOpenEntity={openNotification} />
            <button className="btn btn-ghost btn-icon btn-sm" onClick={toggleTheme} title="Переключить тему" aria-label="Переключить тему">
              <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
            </button>
          </div>
        </header>
        <main className="app-content">
          {route === "deals" && <>
            {pipelinesRequest.error && <RequestState request={pipelinesRequest} />}
            <DealsBoard
              pipelines={pipelines}
              selectedPipelineId={selectedPipelineId}
              onSelectPipeline={(id) => changeQuery({ pipeline: id }, { replace: false })}
              onPipelinesChanged={pipelinesRequest.reload}
              onOpenDeal={(deal) => openDeal(deal.deal_id)}
              revision={dealRevision}
              currentUser={currentUser}
              viewMode={query.get("view") === "list" ? "list" : "kanban"}
              onViewModeChange={(mode) => changeQuery({ view: mode === "list" ? mode : "" })}
            />
          </>}
          {route === "all-deals" && <AllDeals onOpenDeal={(deal) => openDeal(deal.deal_id)} revision={dealRevision}
            filters={query} onFiltersChange={changeQuery} />}
          {route.startsWith("tasks-") && (
            <Tasks key={route} mode={route.slice(6)} currentUser={currentUser} onNavigate={showRoute} boardId={boardId}
              theme={theme}
              initialBoardTaskId={route === "tasks-boards" ? query.get("task") : null}
              onActiveBoardChange={setActiveBoardMeta}
              onOpenBoard={(id, taskId = "") => navigate(
                id
                  ? `/tasks/boards/${encodeURIComponent(id)}${taskId ? `?task=${encodeURIComponent(taskId)}` : ""}`
                  : "/tasks/boards",
                { state: { fromBoardOrigin: `${parentPath}${parentQuery}` } },
              )}
              onBoardChange={(id) => navigate(id ? `/tasks/boards/${encodeURIComponent(id)}` : "/tasks/boards")}
              notificationTaskId={route === "tasks-my" ? query.get("task") : null}
              notificationTaskTab={query.get("tab") === "details" ? "details" : "chat"}
              onCloseNotification={() => state?.fromMessenger ? window.history.back() : changeQuery({ task: "", tab: "" })}
            />
          )}
          {route === "contacts" && <Contacts currentUser={currentUser} viewMode={query.get("view") === "cards" ? "cards" : "table"}
            onViewModeChange={(mode) => changeQuery({ view: mode === "cards" ? mode : "" }, { replace: false })} />}
          {route === "companies" && <Companies currentUser={currentUser} />}
          {route === "company" && <Company tab={companyTab} departmentId={query.get("department") || ""}
            onTabChange={(tab, department) => changeQuery({ tab: tab === "structure" ? "" : tab, department }, { replace: false })}
            canManage={can(currentUser, "org.manage")} canInvite={can(currentUser, "users.invite")}
            currentUserId={currentUser.user_id} assignmentsRevision={assignmentsRevision}
            onAssignmentsChanged={handleAssignmentsChanged}
            onCurrentUserChanged={(user) => { if (user?.user_id === currentUser.user_id) setCurrentUser(user); }} />}
          {route === "messenger" && <Messenger section={chatSection} sections={chatSections} currentUser={currentUser}
            activeId={query.get("chat") || ""} person={chatSection.id === "direct" ? query.get("person") : ""}
            onSection={openMessenger} onChat={(id) => openMessenger(chatSection.id, id)}
            onOpenRecord={(type, id) => {
              if (type === "deal") openDeal(id);
              else navigate(`/tasks/my?task=${encodeURIComponent(id)}&tab=details`, { state: { fromMessenger: true } });
            }} />}
          {route === "profile" && (
            <Profile key={currentUser.user_id} tab={query.get("tab")}
              onTabChange={(tab) => changeQuery({ tab: tab === "overview" ? null : tab }, { replace: false })}
              onUserUpdated={setCurrentUser} onLogout={handleLogout} />
          )}
        </main>
      </div>

      {dealId && <DealDetails key={dealId} dealId={dealId} pipelines={pipelines} currentUser={currentUser}
        initialTab={new URLSearchParams(search).get("tab") === "chat" ? "chat" : "details"}
        onClose={() => state?.fromApp ? window.history.back() : navigate("/deals", { replace: true })}
        onChanged={() => setDealRevision((value) => value + 1)} />}
      <Toaster />
    </div>
    </EmployeeCardProvider>
  );
}
