import { useState } from "react";
import { api } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import { toast } from "../../utils/toast";

export default function Profile({ currentUser, onUserUpdated, theme, onToggleTheme, onLogout }) {
  const [fullName, setFullName] = useState(currentUser.full_name || "");
  const [busy, setBusy] = useState(false);

  const saveProfile = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const updated = await api("/api/users/profile", {
        method: "PATCH",
        body: { full_name: fullName.trim() },
      });
      onUserUpdated(updated);
      toast("Профиль обновлён");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 680 }}>
      <div className="page-head">
        <div>
          <h1 className="page-title">Профиль сотрудника</h1>
          <p className="page-sub">{currentUser.email}</p>
        </div>
        <button className="btn btn-danger" onClick={onLogout}>
          <Icon name="logout" size={16} />
          Выйти
        </button>
      </div>

      <div className="panel panel-pad" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Avatar name={currentUser.full_name} src={currentUser.avatar} size={56} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 16 }}>{currentUser.full_name}</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
              {(currentUser.roles || []).map((r) => (
                <span key={r.role_id} className="badge badge-accent">{r.name}</span>
              ))}
              {(currentUser.departments || []).map((d) => (
                <span key={d.department_id} className="badge">{d.name}</span>
              ))}
            </div>
          </div>
        </div>

        <hr className="divider" />

        <form onSubmit={saveProfile} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="field">
            <label>ФИО</label>
            <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Сохранение..." : "Сохранить"}
            </button>
          </div>
        </form>

        <hr className="divider" />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontWeight: 600 }}>Оформление интерфейса</div>
            <div className="muted" style={{ fontSize: 13 }}>
              Текущая тема: {theme === "dark" ? "Тёмная" : "Светлая"}
            </div>
          </div>
          <button className="btn" onClick={onToggleTheme}>
            <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
            {theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          </button>
        </div>
      </div>
    </div>
  );
}
