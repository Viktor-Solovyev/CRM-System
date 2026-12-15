import { useState } from "react";
import { api, setToken } from "../../api/client";
import { BrandMark } from "../../components/Sidebar/Sidebar";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { toast } from "../../utils/toast";
import "./Auth.css";

export default function Auth({ inviteToken, onLoginSuccess }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullNameDraft, setFullNameDraft] = useState(null);
  const inviteRequest = useApiResource(inviteToken ? `/api/auth/invites/${encodeURIComponent(inviteToken)}` : null);
  const inviteInfo = inviteRequest.data;
  const needsEmail = inviteInfo && !inviteInfo.email;
  const fullName = fullNameDraft ?? inviteInfo?.full_name ?? "";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (busy) return;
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
    if (busy || !inviteInfo) return;
    if (password.length < 8) {
      setError("Пароль должен быть не короче 8 символов");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const data = await api(`/api/auth/invites/${encodeURIComponent(inviteToken)}/accept`, {
        method: "POST",
        body: { full_name: fullName.trim(), password, ...(needsEmail ? { email: email.trim() } : {}) },
      });
      setToken(data.access_token);
      toast("Учётная запись активирована");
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
                ? needsEmail ? "Создайте учётную запись сотрудника" : `Активация доступа для ${inviteInfo.email}`
                : "Проверяем ссылку-приглашение..."
              : "Авторизация только для сотрудников компании"}
          </p>

          {error && <div className="notice notice-error" style={{ marginTop: 16 }}>{error}</div>}

          {inviteToken ? (
            <form className="auth-form" onSubmit={handleAcceptInvite}>
              <label className="field">
                ФИО
                <input
                  className="input"
                  value={fullName}
                  onChange={(e) => setFullNameDraft(e.target.value)}
                  required
                />
              </label>
              {needsEmail && <label className="field">
                Рабочий Email
                <input type="email" className="input" maxLength={255} value={email}
                  onChange={(e) => setEmail(e.target.value)} required />
              </label>}
              <label className="field">
                Придумайте пароль (мин. 8 символов)
                <input
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
              <RequestState request={inviteRequest} />
              <button className="btn btn-primary btn-block" disabled={busy || !inviteInfo}>
                {busy ? "Активация..." : "Активировать аккаунт"}
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleLogin}>
              <label className="field">
                Логин или email
                <input
                  type="text"
                  autoComplete="username"
                  className="input"
                  placeholder="name@company.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                Пароль
                <input
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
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
