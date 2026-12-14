import { useState } from "react";
import { api } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import { AssignmentFields, EMPTY_ASSIGNMENTS } from "./UserAssignments";

export default function InviteEmployee({ rolesRequest, departmentsRequest, onClose }) {
  const [email, setEmail] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [assignments, setAssignments] = useState(EMPTY_ASSIGNMENTS);
  const { pending, error, submit } = useSubmit();
  const ready = Boolean(rolesRequest.data && departmentsRequest.data);
  const close = () => { if (!pending) onClose(); };

  function createInvite(event) {
    event.preventDefault();
    submit(async () => {
      const result = await api("/api/auth/invites", {
        method: "POST", body: { email: email.trim(), ...assignments },
      });
      setInviteLink(new URL(result.invite_path, window.location.origin).href);
      setEmail("");
      setAssignments(EMPTY_ASSIGNMENTS);
      toast("Ссылка-приглашение создана");
    });
  }

  return (
    <Modal title="Пригласить сотрудника" width={620} onClose={close}>
      <form className="form-stack" onSubmit={createInvite}>
        <fieldset className="form-fieldset form-stack" disabled={pending}>
          <label className="field">
            Email сотрудника
            <input type="email" className="input" placeholder="email@company.local"
              value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          {ready
            ? <AssignmentFields roles={rolesRequest.data.items} departments={departmentsRequest.data.items}
              value={assignments} onChange={setAssignments} />
            : <><RequestState request={rolesRequest} /><RequestState request={departmentsRequest} /></>}
        </fieldset>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        {inviteLink && <div className="notice notice-success mono preserve-lines">
          <a href={inviteLink} target="_blank" rel="noreferrer">{inviteLink}</a>
        </div>}
        <div className="form-actions">
          <button type="button" className="btn" disabled={pending} onClick={close}>{inviteLink ? "Готово" : "Отмена"}</button>
          <button className="btn btn-primary" disabled={pending || !ready}>Создать ссылку</button>
        </div>
      </form>
    </Modal>
  );
}
