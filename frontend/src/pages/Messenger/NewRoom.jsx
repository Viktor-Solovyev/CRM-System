import { useState } from "react";
import { api } from "../../api/client";
import CheckboxGroup from "../../components/CheckboxGroup/CheckboxGroup";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useSubmit } from "../../hooks/useSubmit";

export default function NewRoom({ kind, usersRequest, currentUserId, person, onClose, onCreated }) {
  const [direct, setDirect] = useState(person || "");
  const [members, setMembers] = useState([]);
  const [name, setName] = useState("");
  const { pending, error, submit } = useSubmit();
  const users = (usersRequest.data?.items || []).filter((user) => user.is_active && user.user_id !== currentUserId);
  const isGroup = kind === "group";
  const people = isGroup ? members : [direct];
  const ready = people.length > 0 && people.every((id) => users.some((user) => user.user_id === id))
    && (!isGroup || Boolean(name.trim()));
  const label = isGroup ? "Создать группу" : "Открыть диалог";
  const close = () => { if (!pending) onClose(); };

  return (
    <Modal title={isGroup ? "Новая группа" : "Новый диалог"} width={500} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        submit(async () => {
          const room = await api("/api/chats/messenger", {
            method: "POST", body: { kind, name: name.trim(), member_ids: people },
          });
          onCreated(room.chat_id);
        });
      }}>
        <fieldset className="form-fieldset form-stack" disabled={pending}>
          {isGroup && <label className="field">
            Название группы
            <input className="input" value={name} maxLength={120} required onChange={(event) => setName(event.target.value)} />
          </label>}
          <RequestState request={usersRequest} empty={!users.length ? "Доступных сотрудников пока нет" : ""} />
          {users.length > 0 && (isGroup
            ? <CheckboxGroup label="Участники" options={users.map((user) => ({ id: user.user_id, name: user.full_name }))}
              value={members} onChange={setMembers} />
            : <label className="field">
              Собеседник
              <select className="select" value={direct} required onChange={(event) => setDirect(event.target.value)}>
                <option value="">Выберите сотрудника</option>
                {users.map((user) => <option key={user.user_id} value={user.user_id}>{user.full_name}</option>)}
              </select>
            </label>)}
        </fieldset>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" disabled={pending} onClick={close}>Отмена</button>
          <button className="btn btn-primary" disabled={pending || !ready}>{label}</button>
        </div>
      </form>
    </Modal>
  );
}
