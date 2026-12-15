import { useState } from "react";
import { api, can } from "../../api/client";
import DuplicateNotice, { useDuplicateCheck } from "../../components/DuplicateNotice/DuplicateNotice";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { deadlineFromDate, formatDay, formatMoney, httpLink, localDateInput } from "../../utils/format";
import { toast } from "../../utils/toast";

function initialValues(deal, currentUser) {
  return {
    title: deal?.title || "",
    subject: deal?.subject || "",
    amount: deal?.amount ?? "0",
    currency: deal?.currency || "RUB",
    company_id: deal?.company_id || "",
    owner_id: deal?.owner_id || currentUser.user_id,
    deadline_at: localDateInput(deal?.deadline_at),
    contract_url: deal?.contract_url || "",
    primary_contact_id: deal?.contacts?.find((contact) => contact.is_primary)?.contact_id || "",
  };
}

export default function DealForm({ deal, currentUser, pipelineId, stageId, onSaved, onCancel }) {
  const [original] = useState(() => initialValues(deal, currentUser));
  const [draft, setDraft] = useState(original);
  const canSeeContacts = can(currentUser, "contacts.view");
  const usersRequest = useApiResource("/api/users");
  const companiesRequest = useApiResource(canSeeContacts ? "/api/companies?limit=100" : null);
  const contactsRequest = useApiResource(canSeeContacts ? "/api/contacts?limit=100" : null);
  const prevCompany = useApiResource(canSeeContacts && deal?.company_id ? `/api/companies/${deal.company_id}` : null);
  const currentContact = original.primary_contact_id;
  const prevContact = useApiResource(canSeeContacts && currentContact ? `/api/contacts/${currentContact}` : null);
  const { pending, error, submit } = useSubmit();
  const set = (name, value) => setDraft((live) => ({ ...live, [name]: value }));
  const companies = companiesRequest.data?.items || [];
  const users = usersRequest.data?.items || [];
  const contacts = contactsRequest.data?.items || [];
  const readTitle = draft.title.trim();
  const duplicate = useDuplicateCheck("/api/deals", "deal_id", deal?.deal_id, {
    title: readTitle === deal?.title ? "" : readTitle,
  });
  const foundCompany = companies.some((company) => company.company_id === draft.company_id);
  const canAssignOwner = !deal || can(currentUser, "deals.work_all") || can(currentUser, "deals.work_department") || can(currentUser, "deals.work_subdepartments");

  function save(event) {
    event.preventDefault();
    submit(async () => {
      if (!readTitle) throw new Error("Введите название сделки.");
      if (draft.contract_url.trim() && draft.contract_url !== original.contract_url && !httpLink(draft.contract_url.trim())) {
        throw new Error("Введите ссылку на договор с http:// или https://.");
      }
      const fields = { ...draft, title: readTitle, currency: draft.currency.trim().toUpperCase() };
      if (!fields.currency) throw new Error("Введите код валюты.");
      if (!canAssignOwner) delete fields.owner_id;
      const changed = deal
        ? Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== original[key]))
        : fields;
      if ("company_id" in changed) changed.company_id ||= null;
      if ("primary_contact_id" in changed) changed.primary_contact_id ||= null;
      if ("deadline_at" in changed) changed.deadline_at = deadlineFromDate(changed.deadline_at);

      if (!deal) {
        changed.pipeline_id = pipelineId;
        if (stageId) changed.stage_id = stageId;
      }
      if (Object.keys(changed).length === 0) {
        onCancel();
        return;
      }
      if (!(await duplicate.canSave())) return;
      const saved = await api(deal ? `/api/deals/${deal.deal_id}` : "/api/deals", {
        method: deal ? "PATCH" : "POST",
        body: changed,
      });
      toast(deal ? "Сделка обновлена" : "Сделка создана");
      onSaved(saved);
    });
  }

  return (
    <form className="form-stack" onSubmit={save}>
      <DuplicateNotice matches={duplicate.matches} error={duplicate.error} endpoint="/api/deals" idKey="deal_id"
        label={(item) => item.title} fields={[
          ["subject", "Предмет сделки"],
          ["amount", "Сумма", (value, item) => formatMoney(value, item.currency)],
          ["stage_name", "Стадия"],
          ["deadline_at", "Дедлайн", formatDay],
        ]} />
      <fieldset className="form-fieldset form-stack" disabled={pending}>
      <label className="field">
        Название сделки
        <input className="input" required maxLength={255} value={draft.title}
          onChange={(event) => set("title", event.target.value)} />
      </label>
      <label className="field">
        Предмет сделки
        <input className="input" maxLength={500} value={draft.subject} onChange={(event) => set("subject", event.target.value)} />
      </label>
      <div className="field-pair">
        <label className="field">
          Сумма
          <input className="input" type="number" min="0" max="999999999999.99" step="0.01" required value={draft.amount} onChange={(event) => set("amount", event.target.value)} />
        </label>
        <label className="field">
          Валюта
          <input className="input" required maxLength={8} value={draft.currency} onChange={(event) => set("currency", event.target.value)} />
        </label>
      </div>
      <div className="field-pair">
        {canSeeContacts && <label className="field">
          Организация
          <select className="select" value={draft.company_id} onChange={(event) => set("company_id", event.target.value)}>
            <option value="">Не выбрана</option>
            {draft.company_id && !foundCompany && <option value={draft.company_id}>{prevCompany.data?.name || "Текущая организация"}</option>}
            {companies.map((item) => <option key={item.company_id} value={item.company_id}>{item.name}</option>)}
          </select>
        </label>}
        <label className="field">
          Ответственный
          {canAssignOwner ? <select className="select" value={draft.owner_id} onChange={(event) => set("owner_id", event.target.value)}>
            {!users.some((user) => user.user_id === draft.owner_id) && (
              <option value={draft.owner_id}>{draft.owner_id === currentUser.user_id ? currentUser.full_name : "Текущий ответственный"}</option>
            )}
            {users.filter((user) => user.is_active !== false || user.user_id === draft.owner_id).map((user) => (
              <option key={user.user_id} value={user.user_id}>{user.full_name}</option>
            ))}
          </select> : <input className="input" readOnly value={users.find((user) => user.user_id === draft.owner_id)?.full_name || currentUser.full_name} />}
        </label>
      </div>
      {canSeeContacts && <label className="field">
        Основной клиент
        <select className="select" value={draft.primary_contact_id} onChange={(event) => set("primary_contact_id", event.target.value)}>
          <option value="">Не выбран</option>
          {currentContact && !contacts.some((item) => item.contact_id === currentContact) && (
            <option value={currentContact}>{prevContact.data
              ? `${prevContact.data.first_name || ""} ${prevContact.data.last_name || ""}`.trim()
              : "Текущий контакт"}</option>
          )}
          {contacts.map((item) => <option key={item.contact_id} value={item.contact_id}>{`${item.first_name} ${item.last_name}`.trim()}</option>)}
        </select>
      </label>}
      <div className="field-pair">
        <label className="field">
          Дедлайн
          <input type="date" className="input" value={draft.deadline_at} onChange={(event) => set("deadline_at", event.target.value)} />
          <small className="muted">До конца дня по местному времени</small>
        </label>
        <label className="field">
          Ссылка на договор
          <input className="input" maxLength={1000} placeholder="https://…" value={draft.contract_url} onChange={(event) => set("contract_url", event.target.value)} />
        </label>
      </div>
      </fieldset>
      {[usersRequest, companiesRequest, contactsRequest].map((request, index) => request.error
        ? <RequestState key={index} request={request} />
        : null)}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn" disabled={pending} onClick={onCancel}>Отмена</button>
        <button className="btn btn-primary" disabled={pending}>{duplicate.needsConfirmation ? "Сохранить всё равно" : deal ? "Сохранить" : "Создать сделку"}</button>
      </div>
    </form>
  );
}
