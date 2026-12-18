import { useId, useState } from "react";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";

export const EMPTY_DEAL_FILTERS = {
  status: "",
  overdue: "",
  pipeline_id: "",
  stage_id: "",
  owner_id: "",
  amount_min: "",
  amount_max: "",
  deadline_from: "",
  deadline_to: "",
};

function groupStages(options) {
  const pipelines = new Map();
  for (const { pipeline_id, pipeline_name, stage_id, stage_name } of options) {
    if (!pipelines.has(pipeline_id)) pipelines.set(pipeline_id, { id: pipeline_id, name: pipeline_name, stages: [] });
    pipelines.get(pipeline_id).stages.push({ id: stage_id, name: stage_name });
  }
  const byName = (a, b) => a.name.localeCompare(b.name, "ru");
  for (const pipeline of pipelines.values()) pipeline.stages.sort(byName);
  return [...pipelines.values()].sort(byName);
}

export default function DealFilters({ applied, revision, onApply, onClose }) {
  const formId = useId();
  const [draft, setDraft] = useState(applied);
  const [error, setError] = useState("");
  const options = useApiResource("/api/deals/filter-options", revision);
  const users = useApiResource("/api/users");
  const pipelines = groupStages(options.data?.items || []);
  const stageGroups = draft.pipeline_id ? pipelines.filter(({ id }) => id === draft.pipeline_id) : pipelines;
  const employees = users.data?.items || [];

  function update(event) {
    const { name, value, type, checked } = event.target;
    const changes = { [name]: type === "checkbox" ? (checked ? "true" : "") : value };
    if (name === "pipeline_id" && value && !pipelines.find(({ id }) => id === value)?.stages.some(({ id }) => id === draft.stage_id)) {
      changes.stage_id = "";
    }
    setDraft((previous) => ({ ...previous, ...changes }));
    setError("");
  }

  function submit(event) {
    event.preventDefault();
    if (draft.amount_min && draft.amount_max && Number(draft.amount_min) > Number(draft.amount_max)) {
      setError("Минимальная сумма больше максимальной.");
      return;
    }
    if (draft.deadline_from && draft.deadline_to && draft.deadline_from > draft.deadline_to) {
      setError("Начало периода позже его окончания.");
      return;
    }
    onApply(draft);
  }

  return (
    <Modal title="Фильтры сделок" onClose={onClose} footer={
      <div className="deal-filter-footer">
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions deal-filter-actions">
          <button type="button" className="btn" onClick={() => { setDraft(EMPTY_DEAL_FILTERS); setError(""); }}>Сбросить</button>
          <button type="submit" form={formId} className="btn btn-primary">Применить</button>
        </div>
      </div>
    }>
      <form id={formId} className="form-stack deal-filter-form" onSubmit={submit}>
        {(options.loading || options.error) && <RequestState request={options} />}
        {users.error && <RequestState request={users} />}
        <div className="field-pair">
          <label className="field">
            Статус
            <select className="select" name="status" value={draft.status} onChange={update}>
              <option value="">Все статусы</option>
              <option value="open">В работе</option>
              <option value="won">Успешно</option>
              <option value="lost">Отказ</option>
            </select>
          </label>
          <label className="field">
            Ответственный
            <select className="select" name="owner_id" value={draft.owner_id} onChange={update}>
              <option value="">{users.loading ? "Загрузка сотрудников…" : "Все сотрудники"}</option>
              {draft.owner_id && !employees.some(({ user_id }) => user_id === draft.owner_id) &&
                <option value={draft.owner_id}>Выбранный сотрудник</option>}
              {employees.map(({ user_id, full_name }) => <option key={user_id} value={user_id}>{full_name}</option>)}
            </select>
          </label>
          <label className="field">
            Воронка
            <select className="select" name="pipeline_id" value={draft.pipeline_id} onChange={update}>
              <option value="">Все воронки</option>
              {draft.pipeline_id && !pipelines.some(({ id }) => id === draft.pipeline_id) &&
                <option value={draft.pipeline_id}>Выбранная воронка</option>}
              {pipelines.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="field">
            Стадия
            <select className="select" name="stage_id" value={draft.stage_id} onChange={update}>
              <option value="">Все стадии</option>
              {draft.stage_id && !stageGroups.some(({ stages }) => stages.some(({ id }) => id === draft.stage_id)) &&
                <option value={draft.stage_id}>Выбранная стадия</option>}
              {stageGroups.map(({ id, name, stages }) => (
                <optgroup key={id} label={name}>
                  {stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <div className="field-pair">
          <label className="field">
            Сумма от
            <input className="input" type="number" min="0" max="999999999999.99" step="0.01"
              name="amount_min" value={draft.amount_min} onChange={update} />
          </label>
          <label className="field">
            Сумма до
            <input className="input" type="number" min="0" max="999999999999.99" step="0.01"
              name="amount_max" value={draft.amount_max} onChange={update} />
          </label>
          <label className="field">
            Дедлайн с
            <input className="input" type="date" name="deadline_from" value={draft.deadline_from} onChange={update} />
          </label>
          <label className="field">
            Дедлайн по
            <input className="input" type="date" name="deadline_to" value={draft.deadline_to} onChange={update} />
          </label>
        </div>
        <label className="deal-filter-check">
          <input type="checkbox" name="overdue" checked={draft.overdue === "true"} onChange={update} />
          Только просроченные
        </label>
      </form>
    </Modal>
  );
}
