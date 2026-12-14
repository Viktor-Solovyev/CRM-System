import { useCallback, useEffect, useState } from "react";
import { api, clearToken, getToken } from "./api/client";
import Icon from "./components/Icon/Icon";
import Sidebar from "./components/Sidebar/Sidebar";
import Toaster from "./components/Toaster/Toaster";
import Auth from "./pages/Auth/Auth";
import Companies from "./pages/Companies/Companies";
import Company from "./pages/Company/Company";
import Contacts from "./pages/Contacts/Contacts";
import AllDeals from "./pages/Deals/AllDeals";
import DealsBoard from "./pages/Deals/DealsBoard";
import Profile from "./pages/Profile/Profile";
import Tasks from "./pages/Tasks/Tasks";
import { toast } from "./utils/toast";
import "./App.css";

const ROUTE_TITLES = {
  deals: "Воронки сделок",
  "all-deals": "Все сделки",
  "tasks-my": "Задачи / Мои задачи",
  "tasks-boards": "Задачи / Общие задачи",
  "tasks-new": "Задачи / Создать задачу",
  contacts: "Клиенты",
  companies: "Организации",
  company: "Компания и сотрудники",
  profile: "Профиль",
};

function getInviteTokenFromPath() {
  const match = window.location.pathname.match(/^\/invite\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem("crm_theme") || "dark");
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 900);
  const [currentUser, setCurrentUser] = useState(null);
  const [booting, setBooting] = useState(() => Boolean(getToken()));
  const [route, setRoute] = useState("deals");
  const [pipelines, setPipelines] = useState([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState("");
  const inviteToken = getInviteTokenFromPath();

  useEffect(() => {
    document.body.classList.toggle("light-theme", theme === "light");
    localStorage.setItem("crm_theme", theme);
  }, [theme]);

  const loadPipelines = useCallback(async () => {
    try {
      const res = await api("/api/pipelines");
      const list = res.items || [];
      setPipelines(list);
      if (list.length > 0 && !selectedPipelineId) {
        setSelectedPipelineId(list[0].pipeline_id);
      }
    } catch {
      /* обработается при переходе */
    }
  }, [selectedPipelineId]);

  useEffect(() => {
    if (!getToken() || inviteToken) {
      setBooting(false);
      return;
    }
    api("/api/auth/me")
      .then((data) => {
        setCurrentUser(data.user);
        return loadPipelines();
      })
      .catch(() => clearToken())
      .finally(() => setBooting(false));
  }, [inviteToken, loadPipelines]);

  const handleLoginSuccess = useCallback(
    (user) => {
      setCurrentUser(user);
      loadPipelines();
    },
    [loadPipelines],
  );

  const handleLogout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    clearToken();
    setCurrentUser(null);
    toast("Вы вышли из системы");
  }, []);

  if (booting) {
    return (
      <div className="auth-page">
        <div className="muted">Загрузка CRM...</div>
        <Toaster />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        <Auth inviteToken={inviteToken} onLoginSuccess={handleLoginSuccess} />
        <Toaster />
      </>
    );
  }

  return (
    <div className="app-shell">
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed((v) => !v)}
        currentRoute={route}
        onNavigate={setRoute}
        pipelines={pipelines}
        selectedPipelineId={selectedPipelineId}
        onSelectPipeline={(pid) => {
          setSelectedPipelineId(pid);
          setRoute("deals");
        }}
        currentUser={currentUser}
      />

      <div className="app-main">
        <header className="app-header">
          <div className="crumbs">
            <span className="crumb-current">{ROUTE_TITLES[route] || "CRM-System"}</span>
          </div>
          <button
            className="btn btn-ghost btn-icon btn-sm"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            title="Переключить тему"
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
          </button>
        </header>

        <main className="app-content">
          {route === "deals" && (
            <DealsBoard
              pipelines={pipelines}
              selectedPipelineId={selectedPipelineId}
              onSelectPipeline={setSelectedPipelineId}
              onPipelinesChanged={loadPipelines}
            />
          )}
          {route === "all-deals" && <AllDeals />}
          {route === "tasks-my" && <Tasks mode="my" onNavigate={setRoute} />}
          {route === "tasks-boards" && <Tasks mode="boards" onNavigate={setRoute} />}
          {route === "tasks-new" && <Tasks mode="new" onNavigate={setRoute} />}
          {route === "contacts" && <Contacts />}
          {route === "companies" && <Companies />}
          {route === "company" && <Company />}
          {route === "profile" && (
            <Profile
              currentUser={currentUser}
              onUserUpdated={setCurrentUser}
              theme={theme}
              onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              onLogout={handleLogout}
            />
          )}
        </main>
      </div>

      <Toaster />
    </div>
  );
}
