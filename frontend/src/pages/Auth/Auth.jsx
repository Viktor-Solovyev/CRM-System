import { useEffect, useState } from "react";
import { api, clearToken, getToken, setToken } from "../../api/client";
import { BrandMark } from "../../components/Sidebar/Sidebar";
import { toast } from "../../utils/toast";
import "./Auth.css";

export default function Auth({ inviteToken, onLoginSuccess }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [inviteInfo, setInviteInfo] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (inviteToken) {
      api(`/api/auth/invites/${encodeURIComponent(inviteToken)}`)
        .then((data) => {
          setInviteInfo(data);
          setEmail(data.email || "");
          setFullName(data.full_name || "");
        })
        .catch((err) => setError(err.message));
      return;
    }

    if (!getToken()) return;
    api("/api/auth/me")
      .then((data) => onLoginSuccess(data.user))
      .catch(() => clearToken());
  }, [inviteToken, onLoginSuccess]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: { email: email.trim(), password },
      });
      setToken(data.access_token);
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (e) => {
    e.preventDefault();
    if (password.length < 8) {
      setError("Пароль должен быть не короче 8 символов");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const data = await api(`/api/auth/invites/${encodeURIComponent(inviteToken)}/accept`, {
        method: "POST",
        body: { full_name: fullName.trim(), password },
      });
      setToken(data.access_token);
      toast("Учётная запись активирована");
      window.history.replaceState({}, "", "/");
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-box">
        <div className="auth-brand">
          <BrandMark size={32} />
          <span>CRM-System</span>
        </div>

        <div className="auth-card">
          <h1 className="auth-title">{inviteToken ? "Приглашение в команду" : "Вход в CRM"}</h1>
          <p className="auth-subtitle">
            {inviteToken
              ? inviteInfo
                ? `Активация доступа для ${inviteInfo.email}`
                : "Проверяем ссылку-приглашение..."
              : "Авторизация только для сотрудников компании"}
          </p>

          {error && <div className="notice notice-error" style={{ marginTop: 16 }}>{error}</div>}

          {inviteToken ? (
            <form className="auth-form" onSubmit={handleAcceptInvite}>
              <div className="field">
                <label>ФИО</label>
                <input
                  className="input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Придумайте пароль (мин. 8 символов)</label>
                <input
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button className="btn btn-primary btn-block" disabled={busy || !inviteInfo}>
                {busy ? "Активация..." : "Активировать аккаунт"}
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleLogin}>
              <div className="field">
                <label>Рабочий Email</label>
                <input
                  type="email"
                  className="input"
                  placeholder="name@company.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Пароль</label>
                <input
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button className="btn btn-primary btn-block" disabled={busy}>
                {busy ? "Входим..." : "Войти"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
