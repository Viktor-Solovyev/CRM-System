import { useState } from "react";
import { api, can } from "../../api/client";
import DuplicateNotice, { useDuplicateCheck } from "../../components/DuplicateNotice/DuplicateNotice";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useSubmit } from "../../hooks/useSubmit";
import { formatDay } from "../../utils/format";
import { toast } from "../../utils/toast";

const CONTACT_FIELDS = [
  ["first_name", "Имя", 120, true], ["last_name", "Фамилия", 120], ["middle_name", "Отчество", 120],
  ["company_id", "Организация", "company"], ["position", "Должность", 150], ["phone", "Телефон", 40],
  ["extra_phone", "Дополнительный телефон", 40], ["email", "Email", 255], ["messenger", "Мессенджер", 150],
  ["source", "Источник", 150], ["comment", "Комментарий", 3000], ["pdn_consent", "Согласие на обработку персональных данных", "bool"],
];
const COMPANY_FIELDS = [
  ["name", "Название организации", 255, true], ["inn", "ИНН", 20], ["kpp", "КПП", 20],
  ["ogrn", "ОГРН", 20], ["legal_address", "Юридический адрес", 1000], ["actual_address", "Фактический адрес", 1000],
  ["bik", "БИК", 20], ["bank_account", "Расчётный счёт", 40], ["corr_account", "Корреспондентский счёт", 40],
  ["signatory_name", "Подписант", 200], ["signatory_basis", "Основание полномочий", 200],
  ["phone", "Телефон", 40], ["email", "Email", 255], ["website", "Сайт", 255], ["industry", "Отрасль", 150],
];

const TYPES = {
  contacts: {
    endpoint: "/api/contacts",
    id: "contact_id",
    title: "Клиенты",
    create: "Новый клиент",
    label: (record) => [record.last_name, record.first_name, record.middle_name].filter(Boolean).join(" ") || "Клиент",
    fields: CONTACT_FIELDS,
    columns: [["company_name", "Организация"], ["phone", "Телефон"], ["email", "Email"]],
    duplicateKeys: ["phone", "email"],
    duplicateFields: [["company_name", "Организация"], ["phone", "Телефон"], ["email", "Email"]],
    search: "Поиск по ФИО, телефону, email…",
  },
  companies: {
    endpoint: "/api/companies",
    id: "company_id",
    title: "Организации",
    create: "Новая организация",
    label: (record) => record.name,
    fields: COMPANY_FIELDS,
    columns: [["inn", "ИНН"], ["kpp", "КПП"], ["phone", "Телефон"], ["email", "Email"]],
    duplicateKeys: ["name", "inn"],
    duplicateFields: [["inn", "ИНН"], ["kpp", "КПП"], ["ogrn", "ОГРН"], ["legal_address", "Юридический адрес"]],
    search: "Поиск по названию или ИНН…",
  },
};

function RecordForm({ type, config, record, onCancel, onSave }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(config.fields.map(([field, , kind]) => [
    field, record?.[field] ?? (kind === "bool" ? false : ""),
  ])));
  const companiesRequest = useApiResource(type === "contacts" ? "/api/companies?limit=100" : null);
  const companies = companiesRequest.data?.items || [];
  const { pending, error, submit } = useSubmit();
  const criteria = Object.fromEntries(config.duplicateKeys.map((key) => [key, draft[key].trim()]));
  const criteriaChanged = !record || config.duplicateKeys.some((key) => criteria[key] !== String(record[key] || "").trim());
  const duplicate = useDuplicateCheck(config.endpoint, config.id, record?.[config.id], criteriaChanged ? criteria : {});
  const set = (field, value) => setDraft((live) => ({ ...live, [field]: value }));

  function save(event) {
    event.preventDefault();
    submit(async () => {
      const body = Object.fromEntries(config.fields.map(([field, , kind]) => [
        field, kind === "bool" ? Boolean(draft[field]) : kind === "company" ? draft[field] || null : draft[field].trim(),
      ]));
      if (config.fields.some(([field, , , required]) => required && !body[field])) throw new Error("Заполните обязательные поля.");
      if (!(await duplicate.canSave())) return;
      const updated = await api(record ? `${config.endpoint}/${record[config.id]}` : config.endpoint, {
        method: record ? "PATCH" : "POST",
        body,
      });
      onSave(updated);
    });
  }

  return (
    <form className="form-stack" onSubmit={save}>
      <DuplicateNotice matches={duplicate.matches} error={duplicate.error} endpoint={config.endpoint} idKey={config.id}
        label={config.label} fields={config.duplicateFields} />
      <fieldset className="form-fieldset field-pair" disabled={pending}>
        {config.fields.map(([field, label, kind, required]) => (
          <label className={kind === "bool" ? "check-label full-field" : `field ${kind === 3000 ? "full-field" : ""}`} key={field}>
            {kind === "bool"
              ? <><input type="checkbox" checked={draft[field]} onChange={(event) => set(field, event.target.checked)} />{label}</>
              : <>{label}
                {kind === "company" ? (
                  <select className="select" value={draft[field]} onChange={(event) => set(field, event.target.value)}>
                    <option value="">Не выбрана</option>
                    {draft[field] && !companies.some((company) => company.company_id === draft[field]) && (
                      <option value={draft[field]}>{record?.company_name || "Текущая организация"}</option>
                    )}
                    {companies.map((company) => <option key={company.company_id} value={company.company_id}>{company.name}</option>)}
                  </select>
                ) : kind === 3000 ? (
                  <textarea className="textarea" maxLength={kind} value={draft[field]} onChange={(event) => set(field, event.target.value)} />
                ) : (
                  <input className="input" type={field.includes("phone") ? "tel" : field === "email" ? "email" : "text"}
                    maxLength={kind} required={required} value={draft[field]} onChange={(event) => set(field, event.target.value)} />
                )}
              </>}
          </label>
        ))}
      </fieldset>
      {companiesRequest.error && <RequestState request={companiesRequest} />}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={pending}>Отмена</button>
        <button className="btn btn-primary" disabled={pending}>
          {duplicate.needsConfirmation ? "Сохранить всё равно" : record ? "Сохранить" : "Создать"}
        </button>
      </div>
    </form>
  );
}

function RecordDialog({ type, config, recordId, editable, onChanged, onClose }) {
  const [editing, setEditing] = useState(!recordId);
  const [confirm, setConfirm] = useState("");
  const request = useApiResource(recordId ? `${config.endpoint}/${recordId}` : null);
  const record = request.data;
  const closeEdit = () => recordId ? setEditing(false) : onClose();

  const save = () => {
    toast(recordId ? "Изменения сохранены" : "Карточка создана");
    if (recordId) {
      setEditing(false);
      request.reload();
    } else {
      onClose();
    }
    onChanged();
  };

  async function confirmAction() {
    if (confirm === "delete") {
      await api(`${config.endpoint}/${recordId}`, { method: "DELETE" });
      onClose();
      toast("Карточка удалена");
    } else {
      await api(`${config.endpoint}/${recordId}/anonymize`, { method: "POST" });
      request.reload();
      toast("Контакт обезличен");
    }
    onChanged();
  }

  return (
    <>
      <Modal title={recordId ? (record ? config.label(record) : "Карточка") : config.create} width={670} onClose={onClose}>
        {editing ? <RecordForm type={type} config={config} record={record} onCancel={closeEdit} onSave={save} />
          : !record ? <RequestState request={request} /> : (
            <div className="form-stack">
              {request.error && <RequestState request={request} />}
              {record.is_anonymized && <p className="notice notice-warning">Контакт обезличен</p>}
              <dl className="record-details">
                {config.fields.map(([field, label, kind]) => (
                  <div className="detail-field" key={field}>
                    <dt>{label}</dt>
                    <dd>{kind === "bool"
                      ? record[field] ? `Есть${record.pdn_consent_date ? ` · ${formatDay(record.pdn_consent_date)}` : ""}` : "Нет"
                      : kind === "company" ? record.company_name || "—" : record[field] || "—"}</dd>
                  </div>
                ))}
              </dl>
              {editable && (
                <div className="form-actions">
                  <button className="btn btn-danger" disabled={request.loading} onClick={() => setConfirm("delete")}>Удалить</button>
                  {type === "contacts" && !record.is_anonymized && (
                    <button className="btn" disabled={request.loading} onClick={() => setConfirm("anonymize")}>Обезличить</button>
                  )}
                  {!record.is_anonymized && <button className="btn btn-primary" disabled={request.loading} onClick={() => setEditing(true)}>Редактировать</button>}
                </div>
              )}
            </div>
          )}
      </Modal>
      {confirm && record && (
        <ConfirmAction title={confirm === "delete" ? "Удаление карточки" : "Обезличивание контакта"}
          buttonLabel={confirm === "delete" ? "Удалить карточку" : "Обезличить контакт"}
          onConfirm={confirmAction} onClose={() => setConfirm("")}>
          <p><strong>{config.label(record)}</strong></p>
          <p>{confirm === "delete"
            ? "Карточка исчезнет из справочника."
            : "Имя, телефон, email и другие персональные данные будут очищены. Связи со сделками сохранятся."}</p>
        </ConfirmAction>
      )}
    </>
  );
}

export default function Directory({ type, currentUser }) {
  const config = TYPES[type];
  const [q, setQuery] = useState("");
  const [dialog, setDialog] = useState(null);
  const editable = can(currentUser, "contacts.work");
  const params = new URLSearchParams({ q: q.trim() });
  const collection = usePagedCollection(`${config.endpoint}?${params}`);
  const colSpan = config.columns.length + 1;

  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">{config.title}</h1>
        <div className="inline-form">
          <input className="input input-sm" type="search" aria-label={config.search} placeholder={config.search} value={q}
            onChange={(event) => setQuery(event.target.value)} />
          {editable && <button className="btn btn-primary btn-sm" onClick={() => setDialog({ id: null })}>+ {config.create}</button>}
        </div>
      </div>
      <div className="panel app-table">
        <table className="data-table">
          <thead><tr><th>{type === "contacts" ? "Клиент" : "Организация"}</th>
            {config.columns.map(([key, label]) => <th key={key}>{label}</th>)}
          </tr></thead>
          <tbody>
            {collection.items.map((record) => {
              const id = record[config.id];
              return (
                <tr key={id} className="record-row" onClick={() => setDialog({ id })}>
                  <td><button className="link-btn row-title" onClick={(event) => {
                    event.stopPropagation();
                    setDialog({ id });
                  }}>{config.label(record)}</button>
                    {record.is_anonymized && <div className="muted">Обезличен</div>}
                  </td>
                  {config.columns.map(([key]) => <td key={key}>{record[key] || "—"}</td>)}
                </tr>
              );
            })}
            {(collection.items.length === 0 || collection.error) && (
              <tr><td colSpan={colSpan}><RequestState request={collection} empty="Карточки не найдены" /></td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination collection={collection} />
      {dialog && <RecordDialog key={dialog.id ?? "new"} type={type} config={config} recordId={dialog.id} editable={editable}
        onClose={() => setDialog(null)} onChanged={collection.reload} />}
    </div>
  );
}
