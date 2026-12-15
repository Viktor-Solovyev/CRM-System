import { useState } from "react";
import { api } from "../../api/client";
import { useApiResource } from "../../hooks/useApiResource";
import Modal from "../Modal/Modal";
import RequestState from "../RequestState/RequestState";

export function useDuplicateCheck(endpoint, idKey, currentId, values) {
  const [result, setResult] = useState(null);
  const key = JSON.stringify(values);
  const current = result?.key === key ? result : null;

  async function canSave() {
    if (current || !Object.values(values).some(Boolean)) return true;
    try {
      const { duplicates } = await api(`${endpoint}/check-duplicates`, { method: "POST", body: values });
      const matches = (duplicates || []).filter((item) => item[idKey] !== currentId);
      setResult({ key, matches, error: "" });
      return matches.length === 0;
    } catch (failure) {
      setResult({ key, matches: [], error: failure.message });
      return false;
    }
  }

  return {
    canSave,
    matches: current?.matches || [],
    error: current?.error || "",
    needsConfirmation: Boolean(current?.matches.length || current?.error),
  };
}

function DuplicatePreview({ endpoint, id, label, fields, onClose }) {
  const request = useApiResource(`${endpoint}/${id}`);
  const record = request.data;
  return (
    <Modal title={record ? label(record) : "Найденная карточка"} compact onClose={onClose}>
      {record ? (
        <dl className="record-details">
          {fields.map(([key, name, format]) => (
            <div key={key} className="detail-field">
              <dt>{name}</dt><dd>{(format ? format(record[key], record) : record[key]) || "—"}</dd>
            </div>
          ))}
        </dl>
      ) : <RequestState request={request} />}
    </Modal>
  );
}

export default function DuplicateNotice({ matches, error, endpoint, idKey, label, fields }) {
  const [opened, setOpened] = useState(null);
  return (
    <>
      {error && <p className="notice notice-warning" role="status">{`Не удалось проверить дубли. ${error}`}</p>}
      {matches.length > 0 && (
        <div className="notice notice-warning form-stack" role="status">
          <strong>Найдены похожие записи</strong>
          <ul className="duplicate-list">
            {matches.map((item) => (
              <li key={item[idKey]}>
                <button type="button" className="link-btn row-title" onClick={() => setOpened(item[idKey])}>{label(item)}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {opened && <DuplicatePreview endpoint={endpoint} id={opened} label={label} fields={fields} onClose={() => setOpened(null)} />}
    </>
  );
}
