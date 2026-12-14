import { useState } from "react";
import { api } from "../../api/client";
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
    primary_contact_id: "",
  };
}

export default function DealForm({ deal, currentUser, pipelineId, stageId, onSaved, onCancel }) {
  const [original] = useState(() => initialValues(deal, currentUser));
  const [draft, setDraft] = useState(original);
  const usersRequest = useApiResource("/api/users");
  const companiesRequest = useApiResource("/api/companies?limit=100");
  const contactsRequest = useApiResource(deal ? null : "/api/contacts?limit=100");
  const prevCompany = useApiResource(deal?.company_id ? `/api/companies/${deal.company_id}` : null);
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

  function save(event) {
    event.preventDefault();
    submit(async () => {
      if (!readTitle) throw new Error("Введите название сделки.");
      if (draft.contract_url.trim() && draft.contract_url !== original.contract_url && !httpLink(draft.contract_url.trim())) {
        throw new Error("Введите ссылку на договор с http:// или https://.");
      }
      const fields = { ...draft, title: readTitle, currency: draft.currency.trim().toUpperCase() };
      if (!fields.currency) throw new Error("Введите код валюты.");
      if (deal) delete fields.primary_contact_id;
      const changed = deal
        ? Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== original[key]))
        : fields;
      if ("company_id" in changed) changed.company_id ||= null;
      if ("deadline_at" in changed) changed.deadline_at = deadlineFromDate(changed.deadline_at);

      if (!deal) {
        changed.pipeline_id = pipelineId;
        if (stageId) changed.stage_id = stageId;
        changed.primary_contact_id ||= null;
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
        <label className="field">
          Организация
          <select className="select" value={draft.company_id} onChange={(event) => set("company_id", event.target.value)}>
            <option value="">Не выбрана</option>
            {draft.company_id && !foundCompany && <option value={draft.company_id}>{prevCompany.data?.name || "Текущая организация"}</option>}
            {companies.map((item) => <option key={item.company_id} value={item.company_id}>{item.name}</option>)}
          </select>
        </label>
        <label className="field">
          Ответственный
          <select className="select" value={draft.owner_id} onChange={(event) => set("owner_id", event.target.value)}>
            {!users.some((user) => user.user_id === draft.owner_id) && (
              <option value={draft.owner_id}>{draft.owner_id === currentUser.user_id ? currentUser.full_name : "Текущий ответственный"}</option>
            )}
            {users.filter((user) => user.is_active !== false || user.user_id === draft.owner_id).map((user) => (
              <option key={user.user_id} value={user.user_id}>{user.full_name}</option>
            ))}
          </select>
        </label>
      </div>
      {!deal && <label className="field">
        Основной клиент
        <select className="select" value={draft.primary_contact_id} onChange={(event) => set("primary_contact_id", event.target.value)}>
          <option value="">Не выбран</option>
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
