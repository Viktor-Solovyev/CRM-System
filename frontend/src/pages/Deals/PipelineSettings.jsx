import { useState } from "react";
import { api } from "../../api/client";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";

const EMPTY_STAGE = { name: "", color: "#2cb98a" };

function StageInputs({ stage, label, onChange }) {
  return (
    <>
      <label className="field">
        {label}
        <input className="input" maxLength={120} value={stage.name} onChange={(event) => onChange({ ...stage, name: event.target.value })} />
      </label>
      <label className="field">
        Цвет
        <input className="input stage-color" type="color" value={stage.color} onChange={(event) => onChange({ ...stage, color: event.target.value })} />
      </label>
    </>
  );
}

export function NewPipeline({ onClose, onCreated }) {
  const [name, setName] = useState("");
  const [stages, setStages] = useState([{ ...EMPTY_STAGE, name: "В работе" }]);
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };

  return (
    <Modal title="Новая воронка" width={620} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          if (name.trim().length < 2) throw new Error("Введите название воронки.");
          const pipeline = await api("/api/pipelines", {
            method: "POST",
            body: { name: name.trim(), middle_stages: stages.filter((stage) => stage.name.trim()).map((stage) => ({ ...stage, name: stage.name.trim() })) },
          });
          onCreated(pipeline);
          onClose();
        });
      }}>
        <label className="field">
          Название воронки
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={150} required />
        </label>
        {stages.map((stage, index) => (
          <div className="stage-inputs" key={index}>
            <StageInputs stage={stage} label={`Промежуточная стадия ${index + 1}`}
              onChange={(next) => setStages(stages.map((item, position) => position === index ? next : item))} />
            <button type="button" className="btn btn-sm" aria-label={`Убрать стадию ${index + 1}`}
              onClick={() => setStages(stages.filter((_, position) => position !== index))}>Убрать</button>
          </div>
        ))}
        <div><button type="button" className="btn btn-sm" onClick={() => setStages([...stages, EMPTY_STAGE])}>+ Стадия</button></div>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" disabled={pending} onClick={close}>Отмена</button>
          <button className="btn btn-primary" disabled={pending}>Создать</button>
        </div>
      </form>
    </Modal>
  );
}

export default function PipelineSettings({ pipeline, onClose, onChanged }) {
  const [stage, setStage] = useState(EMPTY_STAGE);
  const [deleteStage, setDeleteStage] = useState(null);
  const { pending, error, submit } = useSubmit();
  const url = `/api/pipelines/${pipeline.pipeline_id}/stages`;
  return (
    <Modal title={`Стадии · ${pipeline.name}`} width={620} onClose={() => { if (!pending) onClose(); }}>
      <div className="form-stack">
        <ul className="form-stack">
          {pipeline.stages.map((item) => (
            <li className="panel linked-task" key={item.stage_id}>
              <span className="stage-dot" style={{ backgroundColor: item.color }} />
              <strong>{item.name}</strong>
              {item.is_deletable && item.stage_kind === "normal"
                ? <button type="button" className="btn btn-danger btn-sm push-end" onClick={() => setDeleteStage(item)} aria-label={`Удалить стадию ${item.name}`}>Удалить</button>
                : <span className="muted push-end">Системная стадия</span>}
            </li>
          ))}
        </ul>
        <form className="form-stack" onSubmit={(event) => {
          event.preventDefault();
          if (!stage.name.trim()) return;
          submit(async () => {
            await api(url, { method: "POST", body: { ...stage, name: stage.name.trim() } });
            setStage(EMPTY_STAGE);
            await onChanged();
            toast("Стадия добавлена");
          });
        }}>
          <div className="stage-inputs">
            <StageInputs stage={stage} label="Новая стадия" onChange={setStage} />
            <button className="btn btn-primary" disabled={pending || !stage.name.trim()}>Добавить стадию</button>
          </div>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
        </form>
      </div>
      {deleteStage && (
        <ConfirmAction title="Удаление стадии" buttonLabel="Удалить стадию" onClose={() => setDeleteStage(null)}
          onConfirm={async () => {
            try {
              await api(`${url}/${deleteStage.stage_id}`, { method: "DELETE" });
            } catch (failure) {
              if (failure.status === 409) throw new Error("Сначала перенесите сделки из этой стадии.");
              throw failure;
            }
            await onChanged();
            toast("Стадия удалена");
          }}>
          <p>Удалить стадию «{deleteStage.name}»?</p>
        </ConfirmAction>
      )}
    </Modal>
  );
}
