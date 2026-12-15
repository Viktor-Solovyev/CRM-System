import { useState } from "react";
import { api, can } from "../../api/client";
import EntityChat from "../../components/EntityChat/EntityChat";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import Pagination from "../../components/Pagination/Pagination";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { EmployeeLink } from "../Profile/EmployeeCard";
import { usePagedCollection } from "../../hooks/usePagedCollection";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDateTime, formatDay, formatMoney, httpLink } from "../../utils/format";
import { toast } from "../../utils/toast";
import TaskDetails from "../Tasks/TaskDetails";
import TaskForm from "../Tasks/TaskForm";
import { TASK_STATUS_LABELS } from "../Tasks/taskStatus";
import DealForm from "./DealForm";
import { canEditDeal, moveDeal } from "./dealApi";

const OPTIONAL_FIELDS = [
  { key: "subject", label: "Предмет сделки" },
  { key: "amount", label: "Сумма" },
  { key: "deadline_at", label: "Дедлайн" },
  { key: "company_id", label: "Организация" },
  { key: "contract_url", label: "Ссылка на договор" },
];
const ACTIVITY_LABELS = {
  deal_created: "создал сделку",
  deal_updated: "обновил сделку",
  deal_stage_changed: "изменил стадию",
};

function RelatedTasks({ deal, users, currentUser }) {
  const [task, setTask] = useState(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState([]);
  const request = usePagedCollection(`/api/tasks?deal_id=${deal.deal_id}`);
  const pendingList = request.offset === 0 && (request.loading || request.error);
  const tasks = [
    ...request.items,
    ...(pendingList ? created.filter((item) => !request.items.some((serverItem) => item.task_id === serverItem.task_id)) : []),
  ];

  return (
    <div className="form-stack">
      {can(currentUser, "tasks.work_own") && !creating && (
        <div><button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>+ Задача по сделке</button></div>
      )}
      {creating && (
        <div className="panel panel-pad">
          <TaskForm linkedDeal={deal} currentUser={currentUser} onCancel={() => setCreating(false)} onCreated={(item) => {
            setCreated((previous) => [...previous, item]);
            request.reload();
            setCreating(false);
          }} />
        </div>
      )}
      <RequestState request={request} empty={!tasks.length ? "У сделки пока нет задач" : ""} />
      {tasks.map((item) => {
        const userId = item.taken_by_user_id || item.assignee_user_id;
        const assignee = users.find((user) => user.user_id === userId);
        return (
          <div key={item.task_id} className="panel linked-task">
            <button className="link-btn row-title" onClick={() => setTask(item)}>{item.title}</button>
            <span className="muted">{assignee ? <EmployeeLink user={assignee} variant="name" /> : (item.assignee_role_id ? "Назначена на роль" : "—")}</span>
            <span className="badge">{TASK_STATUS_LABELS[item.status] || item.status}</span>
            {item.deadline_at && <span className="muted">{formatDay(item.deadline_at)}</span>}
          </div>
        );
      })}
      <Pagination collection={request} />
      {task && (
        <TaskDetails key={task.task_id} task={task} currentUser={currentUser} users={users}
          onClose={() => setTask(null)} onChanged={(updated) => {
            if (updated) setCreated((previous) => previous.map((item) => item.task_id === updated.task_id ? updated : item));
            request.reload();
          }} />
      )}
    </div>
  );
}

export default function DealDetails({ dealId, currentUser, pipelines, onClose, onChanged, initialTab = "details" }) {
  const [tab, setTab] = useState(initialTab);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [stageChoice, setStageChoice] = useState("");
  const request = useApiResource(`/api/deals/${dealId}`);
  const orgScope = useApiResource("/api/org/scope").data;
  const deal = request.data;
  const users = useApiResource("/api/users").data?.items || [];
  const canSeeContacts = can(currentUser, "contacts.view");
  const company = useApiResource(canSeeContacts && deal?.company_id ? `/api/companies/${deal.company_id}` : null);
  const primary = deal?.contacts?.find((contact) => contact.is_primary);
  const contact = useApiResource(canSeeContacts && primary ? `/api/contacts/${primary.contact_id}` : null);
  const activity = useApiResource(tab === "history" ? `/api/activities?entity_type=deal&entity_id=${dealId}` : null);
  const fields = useApiResource("/api/deals/preferences/fields");
  const stageChange = useSubmit();
  const fieldChange = useSubmit();
  const enabledFields = fields.data?.visible_fields || OPTIONAL_FIELDS.map(({ key }) => key);
  const isEditable = canEditDeal(currentUser, deal, orgScope);
  const canSeeTasks = true;
  const stages = pipelines.find((pipeline) => pipeline.pipeline_id === deal?.pipeline_id)?.stages || [];
  const contractHref = httpLink(deal?.contract_url);
  const refreshDeal = () => { request.reload(); onChanged(); };

  useWebSocket(Boolean(deal), [`deal:${dealId}`], (message) => {
    if (message.type === "activity" && message.event?.entity_id === dealId) {
      activity.reload();
      request.reload();
    }
  }, () => { activity.reload(); request.reload(); });

  const tabs = [["details", "Карточка"], ...(canSeeTasks ? [["tasks", "Задачи"]] : []), ["history", "История"], ["chat", "Чат"], ["fields", "Поля"]];
  const fieldValues = {
    subject: deal?.subject,
    amount: deal && formatMoney(deal.amount, deal.currency),
    deadline_at: formatDay(deal?.deadline_at),
    company_id: company.data?.name || (deal?.company_id ? (company.loading ? "Загрузка…" : "Организация недоступна") : ""),
    contract_url: contractHref ? <a className="link-btn" href={contractHref} target="_blank" rel="noreferrer">Открыть договор</a> : deal?.contract_url,
  };

  return (
    <Modal title={deal?.title || "Сделка"} onClose={() => { if (!stageChange.pending) onClose(); }}>
      {!deal ? <RequestState request={request} /> : (
        <div className="form-stack">
          <div className="tabs-row">
            {tabs.map(([id, label]) => (
              <button key={id} className={`tab-pill ${tab === id ? "active" : ""}`} aria-pressed={tab === id}
                disabled={editing || stageChange.pending} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
          {tab === "details" && (editing ? (
            <DealForm deal={deal} currentUser={currentUser} onCancel={() => setEditing(false)} onSaved={() => {
              refreshDeal();
              setEditing(false);
            }} />
          ) : <>
            {request.error && <RequestState request={request} />}
            <dl className="record-details">
              <dt>Стадия</dt><dd><span className="badge badge-accent">{deal.stage_name}</span></dd>
              <dt>Ответственный</dt><dd>{deal.owner_id ? <EmployeeLink user={users.find((user) => user.user_id === deal.owner_id) || { user_id: deal.owner_id }} variant="name" /> : "—"}</dd>
              <dt>Основной клиент</dt><dd>{contact.data
                ? `${contact.data.first_name || ""} ${contact.data.last_name || ""}`.trim()
                : primary ? (contact.loading ? "Загрузка…" : "Контакт недоступен") : "—"}</dd>
              {OPTIONAL_FIELDS.filter(({ key }) => enabledFields.includes(key)).map(({ key, label }) => (
                <div className="detail-field" key={key}><dt>{label}</dt><dd>{fieldValues[key] || "—"}</dd></div>
              ))}
            </dl>
            {isEditable && <>
              <div className="form-actions">
                <button className="btn" disabled={stageChange.pending || request.loading} onClick={() => setEditing(true)}>Редактировать сделку</button>
                <button className="btn btn-danger" disabled={stageChange.pending || request.loading} onClick={() => setConfirmDelete(true)}>Удалить сделку</button>
              </div>
              {stages.length > 1 && (
                <form className="inline-form stage-move-form" onSubmit={(event) => {
                  event.preventDefault();
                  stageChange.submit(async () => {
                    await moveDeal(deal, stageChoice);
                    setStageChoice("");
                    refreshDeal();
                    toast("Стадия сделки изменена");
                  });
                }}>
                  <select aria-label="Новая стадия" className="select" value={stageChoice} disabled={stageChange.pending}
                    onChange={(event) => setStageChoice(event.target.value)}>
                    <option value="">Выберите стадию</option>
                    {stages.filter((stage) => stage.stage_id !== deal.stage_id).map((stage) => (
                      <option key={stage.stage_id} value={stage.stage_id}>{stage.name}</option>
                    ))}
                  </select>
                  <button className="btn btn-primary" disabled={!stageChoice || stageChange.pending}>Перенести</button>
                </form>
              )}
              {stageChange.error && <p className="notice notice-error" role="alert">{stageChange.error}</p>}
            </>}
          </>)}
          {tab === "tasks" && canSeeTasks && <RelatedTasks deal={deal} users={users} currentUser={currentUser} />}
          {tab === "history" && (
            <div className="form-stack">
              <RequestState request={activity} empty={!(activity.data?.items || []).length ? "Записей истории пока нет" : ""} />
              {activity.data?.items?.map((item) => (
                <div key={item.activity_id} className="panel chat-message">
                  <p><strong>{item.payload?.actor_name || "Система"}</strong> · {ACTIVITY_LABELS[item.event_type] || item.event_type}</p>
                  {item.payload?.to_stage_name && <p className="muted">{item.payload.from_stage_name} → {item.payload.to_stage_name}</p>}
                  <div className="muted">{formatDateTime(item.created_at)}</div>
                </div>
              ))}
            </div>
          )}
          {tab === "chat" && <EntityChat key={dealId} entityType="deal" entityId={dealId} currentUserId={currentUser.user_id} />}
          {tab === "fields" && (
            <div className="form-stack">
              <RequestState request={fields} />
              {fieldChange.error && <p className="notice notice-error" role="alert">{fieldChange.error}</p>}
              {OPTIONAL_FIELDS.map(({ key, label }) => (
                <label key={key} className="check-label">
                  <input type="checkbox" checked={enabledFields.includes(key)} disabled={fieldChange.pending || fields.loading || !fields.data}
                    onChange={(event) => {
                      const next = event.target.checked ? [...enabledFields, key] : enabledFields.filter((field) => field !== key);
                      fieldChange.submit(async () => {
                        await api("/api/deals/preferences/fields", { method: "PUT", body: { visible_fields: next } });
                        fields.reload();
                      });
                    }} />
                  {label}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {confirmDelete && deal && (
        <ConfirmAction
          title="Удаление сделки"
          buttonLabel="Удалить сделку"
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api(`/api/deals/${deal.deal_id}`, { method: "DELETE" });
            onChanged();
            onClose();
            toast("Сделка удалена");
          }}
        >
          <p>Удалить сделку «{deal.title}»?</p>
        </ConfirmAction>
      )}
    </Modal>
  );
}
