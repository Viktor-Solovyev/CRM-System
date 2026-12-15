import { useState } from "react";
import { api } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import { EmployeeLabels } from "./EmployeeCard";
import { ageLabel, todayInputDate } from "./employeeDate";

function profileDraft(user) {
  return {
    full_name: user.full_name,
    position: user.position || "",
    work_phone: user.work_phone || "",
    birth_date: user.birth_date || "",
    share_birth_date: Boolean(user.share_birth_date),
    about: user.about || "",
  };
}

function ProfileForm({ profile, onSave }) {
  const [draft, setDraft] = useState(() => profileDraft(profile));
  const { pending, error, submit } = useSubmit();
  const setField = (field) => (event) => {
    const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    setDraft((current) => ({ ...current, [field]: value }));
  };
  const age = ageLabel(draft.birth_date);
  return (
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      submit(async () => {
        const updated = await api("/api/users/profile", {
          method: "PATCH",
          body: { ...draft, birth_date: draft.birth_date || null, share_birth_date: Boolean(draft.birth_date && draft.share_birth_date) },
        });
        setDraft(profileDraft(updated));
        onSave(updated);
        toast("Профиль обновлён");
      });
    }}>
      <fieldset className="form-fieldset form-stack" disabled={pending}>
        <div className="field-pair">
          <label className="field">ФИО
            <input className="input" autoComplete="name" required minLength={2} maxLength={200}
              value={draft.full_name} onChange={setField("full_name")} />
          </label>
          <label className="field">Должность
            <input className="input" autoComplete="organization-title" maxLength={120}
              value={draft.position} onChange={setField("position")} />
          </label>
          <label className="field">Рабочий email
            <input className="input" type="email" value={profile.email} readOnly />
          </label>
          <label className="field">Рабочий телефон
            <input className="input" type="tel" autoComplete="work tel" maxLength={40}
              value={draft.work_phone} onChange={setField("work_phone")} />
          </label>
          <label className="field">Дата рождения
            <input className="input" type="date" autoComplete="bday" max={todayInputDate()}
              value={draft.birth_date} onChange={setField("birth_date")} />
          </label>
          <div className="field">
            <label htmlFor="profile-age">Возраст</label>
            <output id="profile-age" className="input profile-age">{age || "—"}</output>
          </div>
        </div>
        <label className="check-label">
          <input type="checkbox" checked={Boolean(draft.birth_date && draft.share_birth_date)}
            disabled={!draft.birth_date} onChange={setField("share_birth_date")} />
          Показывать дату рождения и возраст коллегам
        </label>
        <label className="field">О себе
          <textarea className="textarea" maxLength={1000} value={draft.about} onChange={setField("about")}
            placeholder="Расскажите, чем занимаетесь и по каким вопросам к вам можно обратиться" />
        </label>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions"><button className="btn btn-primary">{pending ? "Сохранение…" : "Сохранить"}</button></div>
      </fieldset>
    </form>
  );
}

export default function Profile({ onUserUpdated, theme, onToggleTheme, onLogout }) {
  const request = useApiResource("/api/users/profile");
  const [saved, setSaved] = useState(null);
  const profile = saved || request.data;

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Профиль сотрудника</h1>
        <button className="btn btn-danger" onClick={onLogout}>
          <Icon name="logout" size={16} />Выйти
        </button>
      </div>
      <div className="panel panel-pad profile-panel">
        <RequestState request={request} />
        {profile && <>
          <div className="employee-summary">
            <Avatar name={profile.full_name} src={profile.avatar} size={56} />
            <div>
              <h2>{profile.full_name}</h2>
              {profile.position && <p className="muted">{profile.position}</p>}
              <EmployeeLabels user={profile} />
            </div>
          </div>
          <hr className="divider" />
          <ProfileForm profile={profile} onSave={(updated) => { setSaved(updated); onUserUpdated(updated); }} />
          <hr className="divider" />
        </>}
        <div className="profile-theme">
          <div>
            <strong>Оформление интерфейса</strong>
            <p className="muted">Текущая тема · {theme === "dark" ? "Тёмная" : "Светлая"}</p>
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
