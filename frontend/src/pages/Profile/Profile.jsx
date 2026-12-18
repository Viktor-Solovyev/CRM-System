import { useState } from "react";
import { api } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { toast } from "../../utils/toast";
import { EmployeeLabels, EmployeeLink, EmployeePreviewButton } from "./EmployeeCard";
import ProfileEditor from "./ProfileEditor";
import ProfileFacts from "./ProfileFacts";
import ProfileFieldPicker from "./ProfileFieldPicker";
import { fieldsFor, isEditable, profileFactsFor, profileSections, selectableFields } from "./profileFields";
import "./Profile.css";

const tabs = [
  { id: "overview", label: "Обзор", icon: "list" },
  { id: "work", label: "Работа", icon: "building" },
  { id: "contacts", label: "Контакты", icon: "contacts" },
  { id: "about", label: "Обо мне", icon: "chat" },
  { id: "documents", label: "Документы", icon: "tasks" },
  { id: "settings", label: "Настройки", icon: "settings" },
];

function ProfilePanel({ section, facts, editable, onEdit, onChoose }) {
  const { title, icon } = profileSections[section];
  const editLabel = facts.length ? "Изменить" : "Заполнить поля";
  return (
    <section className={`panel profile-block profile-block-${section}`}>
      <header className="profile-block-head">
        <span className="profile-block-icon"><Icon name={icon} size={19} /></span>
        <h2>{title}</h2>
        {editable && <button type="button" className="btn btn-sm" aria-label={`${editLabel} · ${title}`}
          onClick={() => onEdit(section)}>{editLabel}</button>}
      </header>
      {section === "documents" && <p className="muted profile-private">Эти сведения доступны только вам.</p>}
      {facts.length > 0
        ? <ProfileFacts facts={facts} section={section}
          renderPerson={(person) => <EmployeeLink user={person} variant="name" />} />
        : !editable && <button type="button" className="link-btn profile-add-fields" onClick={onChoose}>
          <Icon name="plus" size={15} /> Добавить поля
        </button>}
    </section>
  );
}

export default function Profile({ tab, onTabChange, onUserUpdated, onLogout }) {
  const request = useApiResource("/api/users/profile");
  const [saved, setSaved] = useState(null);
  const [editor, setEditor] = useState(null);
  const [choosingFields, setChoosingFields] = useState(false);
  const profile = saved || request.data;
  const active = tabs.some(({ id }) => id === tab) ? tab : "overview";

  async function save(body) {
    const updated = await api("/api/users/profile", { method: "PATCH", body });
    setSaved(updated);
    onUserUpdated(updated);
    toast("Профиль обновлён");
  }

  if (!profile) return <div className="page profile-page"><RequestState request={request} /></div>;
  const selected = profile.profile_fields ?? [];
  const chooseFields = () => setChoosingFields(true);

  function renderPanel(section, showEmpty = false) {
    const facts = profileFactsFor(profile, section)
      .filter(({ field }) => active !== "overview" || section !== "work" || !field.fixed);
    const editable = fieldsFor(profile, section).some(isEditable);
    if (!showEmpty && !facts.length && (active === "overview" || !editable)) return null;
    return <ProfilePanel key={section} section={section} facts={facts} editable={editable}
      onEdit={setEditor} onChoose={chooseFields} />;
  }

  function renderColumns(columns, fallbackSection) {
    const visible = columns.map((sections) => {
      const panels = sections.map((section) => renderPanel(section)).filter(Boolean);
      return panels.length ? <div key={sections[0]}>{panels}</div> : null;
    }).filter(Boolean);
    return visible.length ? <div className="profile-columns">{visible}</div> : renderPanel(fallbackSection, true);
  }

  return (
    <div className="page profile-page">
      <section className="panel profile-hero">
        <div className="profile-cover" aria-hidden="true" />
        <div className="profile-hero-body">
          <button type="button" className="profile-hero-avatar" aria-label="Изменить фото профиля" aria-haspopup="dialog"
            title="Изменить фото профиля" onClick={() => setEditor("all")}>
            <Avatar name={profile.full_name} src={profile.avatar} size={88} />
            <span className="profile-avatar-edit"><Icon name="camera" size={14} /></span>
          </button>
          <div className="profile-hero-identity">
            <h1>{profile.full_name}</h1>
            {profile.position?.trim() && <p>{profile.position}</p>}
            <EmployeeLabels user={profile} />
          </div>
          <div className="profile-hero-actions">
            <EmployeePreviewButton user={profile} />
            <button type="button" className="btn" onClick={chooseFields}><Icon name="settings" size={16} />Выбрать поля</button>
            <button type="button" className="btn btn-primary" onClick={() => setEditor("all")}>Редактировать</button>
          </div>
        </div>
        <nav className="profile-nav" aria-label="Разделы профиля">
          {tabs.map(({ id, icon, label }) => (
            <button key={id} type="button" className="profile-nav-item" aria-current={active === id ? "page" : undefined}
              onClick={() => onTabChange(id)}><Icon name={icon} size={17} />{label}</button>
          ))}
        </nav>
      </section>

      {active === "overview" && renderColumns([["work", "story", "skills", "interests"], ["contacts", "personal", "links"]], "contacts")}
      {active === "work" && renderPanel("work", true)}
      {active === "contacts" && renderColumns([["contacts"], ["links"]], "contacts")}
      {active === "about" && renderColumns([["story", "skills"], ["personal", "interests"]], "story")}
      {active === "documents" && renderPanel("documents", true)}
      {active === "settings" && <div className="profile-columns profile-settings">
        <section className="panel profile-block">
          <h2>Видимость профиля</h2>
          <p className="muted">Выбрано полей {selected.length} из {selectableFields.length}.</p>
          {selected.includes("birth_date") && profile.birth_date && <p className="muted">
            Дата рождения и возраст {profile.share_birth_date ? "видны коллегам." : "скрыты от коллег."}
          </p>}
          <button type="button" className="btn" onClick={chooseFields}>Настроить поля</button>
        </section>
        <section className="panel profile-block">
          <h2>Аккаунт</h2>
          <p>{profile.email}</p>
          <button type="button" className="btn btn-danger" onClick={onLogout}><Icon name="logout" size={16} />Выйти</button>
        </section>
      </div>}

      {choosingFields && <ProfileFieldPicker profile={profile} onSave={save} onClose={() => setChoosingFields(false)} />}
      {editor && <ProfileEditor key={`editor-${editor}`} profile={profile} section={editor} onSave={save} onClose={() => setEditor(null)} />}
    </div>
  );
}
