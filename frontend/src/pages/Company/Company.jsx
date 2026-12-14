import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import Modal from "../../components/Modal/Modal";
import { toast } from "../../utils/toast";

export default function Company() {
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [roles, setRoles] = useState([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptParent, setNewDeptParent] = useState("");
  const [newDeptHead, setNewDeptHead] = useState("");
  const [newRoleName, setNewRoleName] = useState("");
  const [openRoleModal, setOpenRoleModal] = useState(false);

  const load = useCallback(async () => {
    try {
      const [uRes, dRes, rRes] = await Promise.all([
        api("/api/users"),
        api("/api/org/departments"),
        api("/api/org/roles"),
      ]);
      setUsers(uRes.items || []);
      setDepartments(dRes.items || []);
      setRoles(rRes.items || []);
    } catch (err) {
      toast(err.message, "error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateInvite = async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/auth/invites", {
        method: "POST",
        body: { email: inviteEmail.trim() },
      });
      setInviteLink(`${window.location.origin}${res.invite_path}`);
      setInviteEmail("");
      toast("Ссылка-приглашение создана");
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleCreateDept = async (e) => {
    e.preventDefault();
    try {
      await api("/api/org/departments", {
        method: "POST",
        body: {
          name: newDeptName.trim(),
          parent_id: newDeptParent || null,
          head_user_id: newDeptHead || null,
        },
      });
      setNewDeptName("");
      toast("Отдел добавлен");
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleCreateRole = async (e) => {
    e.preventDefault();
    try {
      await api("/api/org/roles", {
        method: "POST",
        body: { name: newRoleName.trim(), permissions: { "deals.view": true, "contacts.view": true, "tasks.view": true } },
      });
      setNewRoleName("");
      setOpenRoleModal(false);
      toast("Роль создана");
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const handleDeactivate = async (userId) => {
    try {
      const res = await api(`/api/users/${userId}/deactivate`, { method: "POST" });
      toast(res.successor_user_id ? "Сотрудник деактивирован, дела переданы руководителю" : "Сотрудник деактивирован");
      load();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  const usersById = Object.fromEntries(users.map((u) => [u.user_id, u.full_name]));

  const renderDeptTree = (parentId = null, depth = 0) =>
    departments
      .filter((d) => (d.parent_id || null) === parentId)
      .map((dept) => (
        <div key={dept.department_id} style={{ marginLeft: depth * 20, marginTop: 8 }}>
          <div className="panel" style={{ padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <b>{dept.name}</b>
              <span className="muted" style={{ fontSize: 12.5, marginLeft: 10 }}>
                Руководитель: {usersById[dept.head_user_id] || "не назначен"}
              </span>
            </div>
          </div>
          {renderDeptTree(dept.department_id, depth + 1)}
        </div>
      ));

  return (
    <div className="page" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Компания и структура</h1>
          <p className="page-sub">Отделы, авторские роли, сотрудники и приглашения</p>
        </div>
        <button className="btn btn-sm" onClick={() => setOpenRoleModal(true)}>+ Авторская роль</button>
      </div>

      <div className="panel panel-pad">
        <h3 style={{ marginBottom: 10 }}>Пригласить сотрудника</h3>
        <form className="inline-form" onSubmit={handleCreateInvite}>
          <input type="email" className="input" placeholder="email@company.local" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
          <button className="btn btn-primary">Создать ссылку</button>
        </form>
        {inviteLink && (
          <div className="notice notice-success mono" style={{ marginTop: 10, wordBreak: "break-all" }}>
            {inviteLink}
          </div>
        )}
      </div>

      <div className="panel panel-pad">
        <h3 style={{ marginBottom: 10 }}>Дерево отделов</h3>
        <form className="inline-form" onSubmit={handleCreateDept} style={{ marginBottom: 12 }}>
          <input className="input input-sm" placeholder="Название отдела" value={newDeptName} onChange={(e) => setNewDeptName(e.target.value)} required />
          <select className="select select-sm" style={{ width: 200 }} value={newDeptParent} onChange={(e) => setNewDeptParent(e.target.value)}>
            <option value="">Корневой отдел</option>
            {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}
          </select>
          <select className="select select-sm" style={{ width: 200 }} value={newDeptHead} onChange={(e) => setNewDeptHead(e.target.value)}>
            <option value="">Без руководителя</option>
            {users.filter((u) => u.is_active).map((u) => <option key={u.user_id} value={u.user_id}>{u.full_name}</option>)}
          </select>
          <button className="btn btn-sm btn-primary">Добавить отдел</button>
        </form>
        {renderDeptTree(null, 0)}
      </div>

      <div className="panel panel-pad">
        <h3 style={{ marginBottom: 10 }}>Роли ({roles.length})</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {roles.map((r) => (
            <span key={r.role_id} className={`badge ${r.is_system ? "badge-accent" : ""}`}>{r.name}</span>
          ))}
        </div>
      </div>

      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Сотрудник</th>
              <th>Роли</th>
              <th>Отделы</th>
              <th>Статус</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.user_id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{u.full_name}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>
                </td>
                <td>{(u.roles || []).map((r) => r.name).join(", ") || "—"}</td>
                <td>{(u.departments || []).map((d) => d.name).join(", ") || "—"}</td>
                <td>
                  <span className={`badge ${u.is_active ? "badge-success" : "badge-danger"}`}>
                    {u.is_active ? "Активен" : "Деактивирован"}
                  </span>
                </td>
                <td style={{ textAlign: "right" }}>
                  {u.is_active && (
                    <button className="btn btn-danger btn-sm" onClick={() => handleDeactivate(u.user_id)}>
                      Деактивировать
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {openRoleModal && (
        <Modal title="Новая авторская роль" width={420} onClose={() => setOpenRoleModal(false)}>
          <form onSubmit={handleCreateRole} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="field">
              <label>Название роли (например: Юрист)</label>
              <input className="input" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} required />
            </div>
            <button className="btn btn-primary">Создать роль</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
