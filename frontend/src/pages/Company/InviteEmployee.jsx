import { useRef, useState } from "react";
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
  { id: "link", label: "По ссылке", icon: "link" },
  { id: "delivery", label: "По почте или SMS", icon: "chat" },
  { id: "register", label: "Зарегистрировать", icon: "contacts" },
];
const MAX_RECIPIENTS = 30;
const recipientRow = (id, address = "") => ({ id, address, surname: "", firstName: "" });
const employeeName = ({ firstName, surname }) => [firstName.trim(), surname.trim()].filter(Boolean).join(" ");
const inviteUrl = (invite) => invite.invite_url || new URL(invite.invite_path, window.location.origin).href;

function deliveryText(result) {
  if (!result) return "";
  if (result.error) return result.error;
  if (result.status === "sent") return result.channel === "sms" ? "SMS принято к отправке." : "Письмо принято к отправке.";
  if (result.status === "unavailable") return result.channel === "sms" ? "SMS ещё не настроены." : "Почтовая отправка ещё не настроена.";
  return "Сервис доставки не подтвердил отправку.";
}

async function copyInvite(url) {
  try {
    await navigator.clipboard.writeText(url);
    toast("Ссылка скопирована");
  } catch {
    toast("Скопируйте адрес через контекстное меню ссылки.", "error");
  }
}

export default function InviteEmployee({ rolesRequest, departmentsRequest, users, canManage, onOrganizationChanged, onClose }) {
  const [mode, setMode] = useState("link");
  const [submittedMode, setSubmittedMode] = useState(null);
  const [assignments, setAssignments] = useState(EMPTY_ASSIGNMENTS);
  const [showAssignments, setShowAssignments] = useState(false);
  const [departmentWizard, setDepartmentWizard] = useState(false);
  const [linkEmail, setLinkEmail] = useState("");
  const [expiresHours, setExpiresHours] = useState(72);
  const [link, setLink] = useState("");
  const [rows, setRows] = useState(() => [recipientRow(1), recipientRow(2)]);
  const [bulk, setBulk] = useState("");
  const [showBulk, setShowBulk] = useState(false);
  const [employee, setEmployee] = useState({ email: "", surname: "", firstName: "", password: "" });
  const nextId = useRef(3);
  const { pending, error, submit } = useSubmit();
  const roles = rolesRequest.data?.items || [];
  const departments = departmentsRequest.data?.items || [];
  const ready = !canManage || Boolean(rolesRequest.data && departmentsRequest.data);
  const close = () => { if (!pending) onClose(); };
  const tab = TABS.find((option) => option.id === mode);
  const selectedNames = [
    ...departments.filter((item) => assignments.department_ids.includes(item.department_id)),
    ...roles.filter((item) => assignments.role_ids.includes(item.role_id)),
  ].map((item) => item.name);
  const waitingRows = rows.filter((row) => row.address.trim() && !row.result?.url);

  function changeRow(id, values) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...values } : row));
  }

  function addRow() {
    const row = recipientRow(nextId.current++);
    setRows((current) => [...current, row]);
  }

  function addBulk() {
    const existing = new Set(rows.map((row) => row.address.trim().toLowerCase()));
    const addresses = [...new Set(bulk.split(/[\s,;]+/).filter(Boolean).map((address) => address.toLowerCase()))]
      .filter((address) => !existing.has(address));
    const filled = rows.filter((row) => row.address.trim() || row.firstName || row.surname);
    const accepted = addresses.slice(0, MAX_RECIPIENTS - filled.length).map((address) => recipientRow(nextId.current++, address));
    if (!accepted.length) return;
    setRows([...filled, ...accepted]);
    setBulk(addresses.slice(accepted.length).join("\n"));
    setShowBulk(accepted.length < addresses.length);
  }

  function handleSubmit(event) {
    event.preventDefault();
    setSubmittedMode(mode);
    submit(async () => {
      if (mode === "link") {
        const invite = await api("/api/auth/invites", {
          method: "POST",
          body: { channel: "link", email: linkEmail.trim() || null, expires_hours: expiresHours, ...assignments },
        });
        setLink(inviteUrl(invite));
      } else if (mode === "register") {
        await api("/api/users", {
          method: "POST",
          body: { email: employee.email.trim(), full_name: employeeName(employee), password: employee.password, ...assignments },
        });
        onOrganizationChanged();
        toast("Учётная запись сотрудника создана");
        onClose();
      } else {
        for (const row of waitingRows) {
          const address = row.address.trim();
          const channel = address.includes("@") ? "email" : "sms";
          try {
            const invite = await api("/api/auth/invites", {
              method: "POST",
              body: { channel, [channel === "email" ? "email" : "phone"]: address, full_name: employeeName(row), ...assignments },
            });
            changeRow(row.id, { result: { channel, status: invite.delivery_status, url: inviteUrl(invite) } });
          } catch (failure) {
            changeRow(row.id, { result: { error: failure.message } });
          }
        }
      }
    });
  }

  return (
    <>
      <Modal title="Пригласить сотрудника" className="invite-modal" onClose={close}>
        <div className="invite-layout">
          <nav className="invite-menu" aria-label="Способ приглашения">
            {TABS.filter(({ id }) => id !== "register" || canManage).map((option) => (
              <button type="button" key={option.id} className="invite-tab" aria-pressed={mode === option.id}
                disabled={pending} onClick={() => setMode(option.id)}>
                <Icon name={option.icon} size={17} />{option.label}
              </button>
            ))}
          </nav>
          <form className="invite-content" onSubmit={handleSubmit}>
            <h2>{tab.label}</h2>
            {canManage && <div className="invite-card invite-assignment">
              <div className="invite-assignment-actions">
                <button type="button" className="btn" aria-expanded={showAssignments}
                  disabled={pending || !ready} onClick={() => setShowAssignments(!showAssignments)}>
                  {selectedNames.length ? selectedNames.join(", ") : "Выбрать отделы и роли"}
                </button>
                <button type="button" className="btn btn-sm" disabled={pending || !departmentsRequest.data}
                  onClick={() => setDepartmentWizard(true)}><Icon name="plus" size={16} />Создать отдел</button>
              </div>
              {!ready && <><RequestState request={rolesRequest} /><RequestState request={departmentsRequest} /></>}
              {showAssignments && <fieldset className="form-fieldset" disabled={pending}>
                <AssignmentFields roles={roles} departments={departments} value={assignments} onChange={setAssignments} />
              </fieldset>}
            </div>}
            <fieldset className="form-fieldset invite-card form-stack" disabled={pending}>
              {mode === "link" && <>
                <p className="muted">Сотрудник откроет ссылку и задаст пароль. Ссылка рассчитана на одну активацию.</p>
                {link && <div className="invite-link inline-form">
                  <a className="input mono" href={link} target="_blank" rel="noreferrer">{link}</a>
                  <button type="button" className="btn btn-primary" onClick={() => copyInvite(link)}>Скопировать ссылку</button>
                </div>}
                <details className="invite-settings">
                  <summary>Настройки ссылки</summary>
                  <div className="field-pair">
                    <label className="field">Закрепить email
                      <input className="input" type="email" maxLength={255} value={linkEmail} placeholder="Необязательно"
                        onChange={(event) => setLinkEmail(event.target.value)} />
                    </label>
                    <label className="field">Срок действия
                      <select className="select" value={expiresHours} onChange={(event) => setExpiresHours(Number(event.target.value))}>
                        <option value={24}>1 день</option><option value={72}>3 дня</option><option value={168}>7 дней</option>
                      </select>
                    </label>
                  </div>
                </details>
              </>}
              {mode === "delivery" && <>
                <p className="muted">Укажите email или номер телефона для каждого сотрудника.</p>
                {rows.map((row, index) => (
                  <div className="form-stack" key={row.id}>
                    <div className="invite-recipient">
                      <label className="field">Email или телефон
                        <input className="input" aria-label={`Email или телефон ${index + 1}`} value={row.address} maxLength={255}
                          placeholder="Email или +7 900 000-00-00" disabled={Boolean(row.result?.url)}
                          onChange={(event) => changeRow(row.id, { address: event.target.value, result: null })} />
                      </label>
                      <label className="field">Фамилия
                        <input className="input" aria-label={`Фамилия ${index + 1}`} value={row.surname} maxLength={90}
                          disabled={Boolean(row.result?.url)} onChange={(event) => changeRow(row.id, { surname: event.target.value })} />
                      </label>
                      <label className="field">Имя
                        <input className="input" aria-label={`Имя ${index + 1}`} value={row.firstName} maxLength={90}
                          disabled={Boolean(row.result?.url)} onChange={(event) => changeRow(row.id, { firstName: event.target.value })} />
                      </label>
                      <button className="btn btn-ghost btn-icon" type="button" aria-label={`Убрать строку ${index + 1}`}
                        disabled={rows.length === 1} onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}>
                        <Icon name="close" size={16} />
                      </button>
                    </div>
                    {row.result && <div className={`notice ${row.result.status === "sent" ? "notice-success" : "notice-warning"} invite-delivery-result`}>
                      <span role={row.result.error ? "alert" : "status"}>{deliveryText(row.result)}</span>
                      {row.result.url && <>
                        <a href={row.result.url} target="_blank" rel="noreferrer" className="link-btn">Открыть ссылку</a>
                        <button type="button" className="btn btn-sm" onClick={() => copyInvite(row.result.url)}>Скопировать ссылку</button>
                      </>}
                    </div>}
                  </div>
                ))}
                <div className="invite-row-actions">
                  <button type="button" className="btn btn-sm" onClick={addRow} disabled={rows.length >= MAX_RECIPIENTS}>Добавить ещё</button>
                  <button type="button" className="btn btn-sm" onClick={() => setShowBulk(!showBulk)} aria-expanded={showBulk}>Вставить список</button>
                </div>
                {showBulk && <div className="form-stack">
                  <label className="field">Список email и телефонов
                    <textarea className="textarea" rows={3} value={bulk} onChange={(event) => setBulk(event.target.value)}
                      placeholder="Один сотрудник на строку" />
                  </label>
                  <div><button type="button" className="btn btn-sm" onClick={addBulk} disabled={!bulk.trim()}>Добавить в список</button></div>
                </div>}
              </>}
              {mode === "register" && <>
                <label className="field">Рабочий email
                  <input className="input" type="email" maxLength={255} required value={employee.email}
                    onChange={(event) => setEmployee({ ...employee, email: event.target.value })} />
                </label>
                <div className="field-pair">
                  <label className="field">Имя
                    <input className="input" required maxLength={90} value={employee.firstName}
                      onChange={(event) => setEmployee({ ...employee, firstName: event.target.value })} />
                  </label>
                  <label className="field">Фамилия
                    <input className="input" required maxLength={90} value={employee.surname}
                      onChange={(event) => setEmployee({ ...employee, surname: event.target.value })} />
                  </label>
                </div>
                <label className="field">Пароль для входа
                  <input className="input" type="password" autoComplete="new-password" required minLength={8} maxLength={72}
                    value={employee.password} onChange={(event) => setEmployee({ ...employee, password: event.target.value })} />
                  <small className="muted">Минимум 8 символов. Сотрудник сможет войти сразу после создания аккаунта.</small>
                </label>
              </>}
              {error && submittedMode === mode && <p className="notice notice-error" role="alert">{error}</p>}
              <div className="form-actions">
                <button type="button" className="btn" onClick={close}>Закрыть</button>
                <button className="btn btn-primary" disabled={pending || !ready || (mode === "delivery" && !waitingRows.length)}>
                  {pending ? "Обработка…" : { link: link ? "Создать новую ссылку" : "Создать ссылку", delivery: "Пригласить", register: "Зарегистрировать" }[mode]}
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
