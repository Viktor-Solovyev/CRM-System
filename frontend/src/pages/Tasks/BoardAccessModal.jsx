import { useState } from "react";
import { api } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";
import { canInviteTaskBoard, canManageTaskBoard } from "./taskStatus";

const BOARD_ROLE_LABELS = {
  owner: "Владелец",
  editor: "Редактор (может приглашать)",
  member: "Участник",
};

const INVITE_STATUS_LABELS = {
  pending: "Ожидает ответа",
  accepted: "Принято",
  declined: "Отклонено",
};

export default function BoardAccessModal({ board, currentUser, onClose, onSaved }) {
  const canManage = canManageTaskBoard(currentUser, board);
  const canInvite = canInviteTaskBoard(currentUser, board);
  const usersRequest = useApiResource("/api/users");
  const invitesRequest = useApiResource(canInvite ? `/api/boards/${board.board_id}/invites` : null);

  const [inviteUserId, setInviteUserId] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const { pending, error, submit } = useSubmit();

  const allUsers = (usersRequest.data?.items || []).filter((u) => u.is_active !== false);
  const usersById = Object.fromEntries((usersRequest.data?.items || []).map((u) => [u.user_id, u]));
  const currentMembers = board.members?.length
    ? board.members
    : (board.member_ids || []).map((uid) => ({ user_id: uid, board_role: uid === board.creator_id ? "owner" : "member" }));
  const memberIdsSet = new Set(currentMembers.map((m) => m.user_id));
  const invitableUsers = allUsers.filter((u) => !memberIdsSet.has(u.user_id));
  const invites = invitesRequest.data?.items || [];

  const sendInvite = (event) => {
    event.preventDefault();
    if (!inviteUserId) return;
    submit(async () => {
      await api(`/api/boards/${board.board_id}/invites`, {
        method: "POST",
        body: { user_id: inviteUserId, board_role: inviteRole },
      });
      setInviteUserId("");
      toast("Персональное приглашение отправлено");
      invitesRequest.reload();
    });
  };

  const changeRole = (userId, nextRole) => submit(async () => {
    const updatedMembers = currentMembers.map((m) => (
      m.user_id === userId ? { ...m, board_role: nextRole } : m
    ));
    await api(`/api/boards/${board.board_id}/members`, {
      method: "PUT",
      body: {
        member_ids: updatedMembers.map((m) => m.user_id),
        members: updatedMembers,
      },
    });
    toast("Роль участника обновлена");
    onSaved?.();
  });

  const removeMember = (userId) => submit(async () => {
    await api(`/api/boards/${board.board_id}/members/${userId}`, { method: "DELETE" });
    toast("Участник исключён из доски");
    onSaved?.();
  });

  return (
    <Modal title={`Участники · ${board.name}`} onClose={() => { if (!pending) onClose(); }}>
      <div className="form-stack">
        {canInvite && (
          <form className="panel panel-pad form-stack" onSubmit={sendInvite}>
            <strong>Персональное приглашение на доску</strong>
            <div className="field-pair">
              <label className="field">Сотрудник
                <select className="select" value={inviteUserId} onChange={(e) => setInviteUserId(e.target.value)}>
                  <option value="">Выберите сотрудника</option>
                  {invitableUsers.map((u) => (
                    <option key={u.user_id} value={u.user_id}>{u.full_name}</option>
                  ))}
                </select>
              </label>
              <label className="field">Права на доске
                <select className="select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                  <option value="member">Участник</option>
                  <option value="editor">Редактор (может приглашать)</option>
                  {canManage && <option value="owner">Владелец</option>}
                </select>
              </label>
            </div>
            <div>
              <button className="btn btn-primary btn-sm" disabled={pending || !inviteUserId}>Отправить приглашение</button>
            </div>
          </form>
        )}

        <div className="form-stack">
          <strong>Текущие участники ({currentMembers.length})</strong>
          <RequestState request={usersRequest} />
          {currentMembers.map((m) => {
            const person = usersById[m.user_id];
            const isCreator = m.user_id === board.creator_id;
            return (
              <div key={m.user_id} className="board-invite-row">
                <span className="task-person-inline">
                  <Avatar name={person?.full_name || "?"} src={person?.avatar} size={26} />
                  <span>
                    <strong>{person?.full_name || "Сотрудник"}</strong>
                    {isCreator && <span className="muted"> · создатель</span>}
                  </span>
                </span>
                <div className="form-actions">
                  {canManage && !isCreator ? (
                    <>
                      <select
                        className="select"
                        value={m.board_role}
                        disabled={pending}
                        onChange={(e) => changeRole(m.user_id, e.target.value)}
                      >
                        {Object.entries(BOARD_ROLE_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>{lbl}</option>
                        ))}
                      </select>
                      <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => removeMember(m.user_id)}>
                        Убрать
                      </button>
                    </>
                  ) : (
                    <span className="badge">{BOARD_ROLE_LABELS[m.board_role] || m.board_role}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {canInvite && invites.length > 0 && (
          <div className="form-stack">
            <strong>Отправленные приглашения</strong>
            {invites.map((inv) => {
              const person = usersById[inv.user_id];
              return (
                <div key={inv.invite_id} className="board-invite-row">
                  <span>{person?.full_name || "Сотрудник"} · {BOARD_ROLE_LABELS[inv.board_role] || inv.board_role}</span>
                  <span className={`badge ${inv.status === "accepted" ? "badge-success" : inv.status === "declined" ? "badge-danger" : "badge-info"}`}>
                    {INVITE_STATUS_LABELS[inv.status] || inv.status}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Закрыть</button>
        </div>
      </div>
    </Modal>
  );
}
