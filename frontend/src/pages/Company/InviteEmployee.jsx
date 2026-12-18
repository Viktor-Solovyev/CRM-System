import { useState } from "react";
import { api } from "../../api/client";
import Icon from "../../components/Icon/Icon";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import DepartmentWizard from "./DepartmentWizard";
import { AssignmentFields, EMPTY_ASSIGNMENTS } from "./UserAssignments";
import "./InviteEmployee.css";

const TABS = [
  { id: "delivery", label: "Почта/SMS", icon: "chat" },
  { id: "link", label: "Ссылка", icon: "link" },
];
const CHANNELS = {
  email: { label: "Почта", field: "Рабочий email", type: "email", maxLength: 255, placeholder: "name@company.ru" },
  sms: { label: "SMS", field: "Номер телефона", type: "tel", maxLength: 40, placeholder: "+7 900 000-00-00" },
};
const inviteUrl = (invite) => invite.invite_url || new URL(invite.invite_path, window.location.origin).href;

function deliveryText(channel, status) {
  if (status === "sent") return channel === "sms" ? "SMS принято к отправке." : "Письмо принято к отправке.";
  if (status === "unavailable") return channel === "sms" ? "SMS ещё не настроены." : "Почтовая отправка ещё не настроена.";
  return "Сервис доставки не подтвердил отправку.";
}

function ShareLink({ url }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast("Ссылка скопирована");
    } catch {
      toast("Скопируйте адрес через контекстное меню ссылки.", "error");
    }
  }

  return <div className="invite-link">
    <a className="invite-link-address mono" href={url} target="_blank" rel="noreferrer">{url}</a>
    <button type="button" className="btn" onClick={copy}>Скопировать ссылку</button>
  </div>;
}

export default function InviteEmployee({ rolesRequest, departmentsRequest, users, canManage, onOrganizationChanged, onClose }) {
  const [mode, setMode] = useState("delivery");
  const [channel, setChannel] = useState("email");
  const [recipients, setRecipients] = useState({ email: "", sms: "" });
  const [deliveries, setDeliveries] = useState({});
  const [submitted, setSubmitted] = useState(null);
  const [assignments, setAssignments] = useState(EMPTY_ASSIGNMENTS);
  const [showAssignments, setShowAssignments] = useState(false);
  const [departmentWizard, setDepartmentWizard] = useState(false);
  const [expiresHours, setExpiresHours] = useState(72);
  const [generated, setGenerated] = useState(null);
  const [linkRequested, setLinkRequested] = useState(false);
  const { pending, error, submit } = useSubmit();
  const roles = rolesRequest.data?.items || [];
  const departments = departmentsRequest.data?.items || [];
  const assignmentsReady = Boolean(rolesRequest.data && departmentsRequest.data);
  const close = () => { if (!pending) onClose(); };
  const tab = TABS.find(({ id }) => id === mode);
  const method = CHANNELS[channel];
  const delivery = deliveries[channel];
  const linkSettings = { ...(canManage ? assignments : EMPTY_ASSIGNMENTS), expires_hours: expiresHours };
  const settingsKey = JSON.stringify(linkSettings);
  const link = generated?.settingsKey === settingsKey ? generated.url : "";
  const selectedNames = [
    ...departments.filter((item) => assignments.department_ids.includes(item.department_id)),
    ...roles.filter((item) => assignments.role_ids.includes(item.role_id)),
  ].map((item) => item.name);
  const activeRequest = mode === "link" ? "link" : channel;

  function generateLink() {
    setLinkRequested(true);
    setSubmitted("link");
    submit(async () => {
      const invite = await api("/api/auth/invites", {
        method: "POST", body: { channel: "link", ...linkSettings },
      });
      setGenerated({ url: inviteUrl(invite), settingsKey });
    });
  }

  function selectMode(nextMode) {
    setMode(nextMode);
    if (nextMode === "link" && !linkRequested) generateLink();
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (mode === "link") {
      generateLink();
      return;
    }
    const destination = recipients[channel].trim();
    if (!destination || delivery?.status === "sent") return;
    setSubmitted(channel);
    submit(async () => {
      const invite = await api("/api/auth/invites", {
        method: "POST",
        body: { channel, [channel === "email" ? "email" : "phone"]: destination, basic_access: true },
      });
      setDeliveries((current) => ({ ...current, [channel]: { status: invite.delivery_status, url: inviteUrl(invite) } }));
    });
  }

  return (
    <>
      <Modal title="Пригласить сотрудника" className="invite-modal" onClose={close}>
        <div className="invite-layout">
          <nav className="invite-menu" aria-label="Способ приглашения">
            {TABS.map((option) => (
              <button type="button" key={option.id} className="invite-tab" aria-pressed={mode === option.id}
                disabled={pending} onClick={() => selectMode(option.id)}>
                <Icon name={option.icon} size={17} />{option.label}
              </button>
            ))}
          </nav>
          <form className="invite-content" onSubmit={handleSubmit}>
            <h2>{tab.label}</h2>
            {canManage && mode === "link" && <div className="invite-card invite-assignment">
              <div className="invite-assignment-actions">
                <button type="button" className="btn" aria-expanded={showAssignments}
                  disabled={pending || !assignmentsReady} onClick={() => setShowAssignments(!showAssignments)}>
                  {selectedNames.length ? selectedNames.join(", ") : "Выбрать отделы и роли"}
                </button>
                <button type="button" className="btn btn-sm" disabled={pending || !departmentsRequest.data}
                  onClick={() => setDepartmentWizard(true)}><Icon name="plus" size={16} />Создать отдел</button>
              </div>
              {!assignmentsReady && <><RequestState request={rolesRequest} /><RequestState request={departmentsRequest} /></>}
              {showAssignments && <fieldset className="form-fieldset" disabled={pending}>
                <AssignmentFields roles={roles} departments={departments} value={assignments} onChange={setAssignments} />
              </fieldset>}
            </div>}
            <fieldset className="form-fieldset invite-card form-stack" disabled={pending}>
              {mode === "link" ? <>
                <label className="field invite-expiration">Срок действия
                  <select className="select" value={expiresHours} onChange={(event) => setExpiresHours(Number(event.target.value))}>
                    <option value={24}>1 день</option><option value={72}>3 дня</option><option value={168}>7 дней</option>
                  </select>
                </label>
                {link ? <ShareLink url={link} /> : generated && !pending &&
                  <p className="muted">Создайте ссылку с выбранными настройками.</p>}
                <p className="muted">Ссылка рассчитана на одну активацию. Сотрудник сам укажет рабочий email, ФИО и пароль.</p>
              </> : <>
                <div className="invite-channel" role="group" aria-label="Канал доставки">
                  {Object.entries(CHANNELS).map(([id, { label }]) => (
                    <button key={id} type="button" className={`tab-pill${channel === id ? " active" : ""}`}
                      aria-pressed={channel === id} onClick={() => setChannel(id)}>{label}</button>
                  ))}
                </div>
                <label className="field">{method.field}
                  <input className="input" type={method.type} placeholder={method.placeholder} maxLength={method.maxLength}
                    required value={recipients[channel]} onChange={(event) => {
                      setRecipients({ ...recipients, [channel]: event.target.value });
                      setDeliveries({ ...deliveries, [channel]: null });
                    }} />
                </label>
                <p className="muted">По одноразовой ссылке сотрудник зарегистрируется и получит базовый доступ к CRM.</p>
                {delivery && <div className={`notice form-stack ${delivery.status === "sent" ? "notice-success" : "notice-warning"}`}>
                  <span role="status">{deliveryText(channel, delivery.status)}</span>
                  {delivery.status !== "sent" && <ShareLink url={delivery.url} />}
                </div>}
              </>}
              {error && submitted === activeRequest && <p className="notice notice-error" role="alert">{error}</p>}
              <div className="form-actions">
                <button type="button" className="btn" onClick={close}>Закрыть</button>
                <button className="btn btn-primary"
                  disabled={pending || (mode === "delivery" && (!recipients[channel].trim() || delivery?.status === "sent"))}>
                  {mode === "link"
                    ? (pending ? "Готовим ссылку…" : link ? "Создать новую ссылку" : "Создать ссылку")
                    : (pending ? "Отправляем…" : "Отправить приглашение")}
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      </Modal>
      {departmentWizard && <DepartmentWizard initialParentId={assignments.department_ids[0]} departments={departments} users={users}
        onClose={() => setDepartmentWizard(false)} onSaved={(department) => {
          setAssignments((current) => ({ ...current, department_ids: [...current.department_ids, department.department_id] }));
          onOrganizationChanged();
        }} />}
    </>
  );
}
