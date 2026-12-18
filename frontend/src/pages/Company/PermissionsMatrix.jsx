import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { EmployeeLink } from "../Profile/EmployeeCard";
import CheckboxGroup from "../../components/CheckboxGroup/CheckboxGroup";
import Icon from "../../components/Icon/Icon";
import ConfirmAction from "../../components/Modal/ConfirmAction";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import SearchInput from "../../components/SearchInput/SearchInput";
import { useSubmit } from "../../hooks/useSubmit";
import { expandPermissions, PERMISSION_SECTIONS, togglePermissionWithCascade } from "../../utils/permissions";
import { toast } from "../../utils/toast";
import PermissionTableViewport from "./PermissionTableViewport";

function savedRoleOrder(key) {
  try {
    const order = JSON.parse(localStorage.getItem(key));
    return Array.isArray(order) ? order.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function HelpTooltip({ text }) {
  if (!text) return null;
  return (
    <span className="perm-help" tabIndex={0} aria-label={text}>
      ?
      <span className="perm-help-tip" role="tooltip">{text}</span>
    </span>
  );
}

function RoleNameModal({ role, roles, initialCopyId = "", onClose, onSaved }) {
  const isEdit = Boolean(role);
  const [name, setName] = useState(role?.name || "");
  const [description, setDescription] = useState(role?.description || "");
  const [copyFromId, setCopyFromId] = useState(initialCopyId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };

  const title = isEdit
    ? `Роль · ${role.name}`
    : initialCopyId
      ? "Копировать роль"
      : "Новая роль";

  return (
    <Modal title={title} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          if (name.trim().length < 2) throw new Error("Введите название роли.");
          if (isEdit) {
            await api(`/api/org/roles/${role.role_id}`, {
              method: "PATCH",
              body: {
                name: name.trim(),
                description: description.trim(),
                permissions: role.permissions || {},
              },
            });
            toast("Роль обновлена");
          } else {
            const source = roles.find((item) => item.role_id === copyFromId);
            const permissions = source?.permissions?.["*"]
              ? expandPermissions({
                "tasks.work_all": true,
                "tasks.assign_other_departments": true,
                "boards.work": true,
                "pipelines.work": true,
                "deals.work_all": true,
                "contacts.work": true,
                "org.manage": true,
              })
              : (source?.permissions || { "tasks.work_own": true, "boards.view": true, "pipelines.view": true, "deals.work_own": true, "contacts.view": true });
            await api("/api/org/roles", {
              method: "POST",
              body: { name: name.trim(), description: description.trim(), permissions },
            });
            toast("Роль создана");
          }
          onSaved();
          onClose();
        });
      }}>
        {!isEdit && roles.length > 0 && (
          <label className="field">
            <span>Взять права за основу</span>
            <select className="select" value={copyFromId} onChange={(event) => setCopyFromId(event.target.value)}>
              <option value="">Базовый набор (свои задачи и сделки)</option>
              {roles.map((item) => (
                <option key={item.role_id} value={item.role_id}>{item.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Название роли</span>
          <input className="input" minLength={2} maxLength={120} required autoFocus value={name}
            onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>Описание</span>
          <textarea className="textarea" maxLength={500} value={description}
            onChange={(event) => setDescription(event.target.value)} />
        </label>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions company-editor-actions">
          {isEdit && !role.is_system && (
            <button type="button" className="btn btn-danger company-editor-delete" disabled={pending}
              onClick={() => setConfirmDelete(true)}>
              Удалить роль
            </button>
          )}
          <button type="button" className="btn" disabled={pending} onClick={close}>Отмена</button>
          <button className="btn btn-primary" disabled={pending}>{isEdit ? "Сохранить" : "Создать"}</button>
        </div>
      </form>
      {confirmDelete && role && (
        <ConfirmAction
          title="Удаление роли"
          buttonLabel="Удалить"
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api(`/api/org/roles/${role.role_id}`, { method: "DELETE" });
            onSaved();
            onClose();
            toast("Роль удалена");
          }}
        >
          <p>Роль «{role.name}» будет удалена, а привязанные сотрудники и отделы потеряют её права.</p>
        </ConfirmAction>
      )}
    </Modal>
  );
}

function RoleAssignmentsModal({ role, users, departments, onClose, onSaved }) {
  const [userIds, setUserIds] = useState(() => role.user_ids || []);
  const [departmentIds, setDepartmentIds] = useState(() => role.department_ids || []);
  const [query, setQuery] = useState("");
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  const term = query.trim().toLocaleLowerCase("ru");
  const activeUsers = users.filter((user) => (
    user.is_active !== false && `${user.full_name} ${user.email}`.toLocaleLowerCase("ru").includes(term)
  ));
  const filteredDepts = departments.filter((dept) => dept.name.toLocaleLowerCase("ru").includes(term));

  return (
    <Modal title={`Сотрудники и отделы · ${role.name}`} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          await api(`/api/org/roles/${role.role_id}/assignments`, {
            method: "PUT",
            body: { user_ids: userIds, department_ids: departmentIds },
          });
          onSaved();
          onClose();
          toast("Назначения роли сохранены");
        });
      }}>
        <SearchInput
          className="input-sm"
          aria-label="Найти отдел или сотрудника"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="field-pair">
          <CheckboxGroup
            label={`Отделы (${departmentIds.length})`}
            options={filteredDepts.map((dept) => ({ id: dept.department_id, name: dept.name }))}
            value={departmentIds}
            onChange={setDepartmentIds}
          />
          <CheckboxGroup
            label={`Сотрудники (${userIds.length})`}
            options={activeUsers.map((user) => ({ id: user.user_id, name: user.full_name }))}
            value={userIds}
            onChange={setUserIds}
          />
        </div>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" disabled={pending} onClick={close}>Отмена</button>
          <button className="btn btn-primary" disabled={pending}>Сохранить</button>
        </div>
      </form>
    </Modal>
  );
}

export default function PermissionsMatrix({
  rolesRequest,
  users,
  departments,
  canManage,
  currentUserId,
  onRolesChanged,
}) {
  const orderKey = `crm_role_column_order:${currentUserId}`;
  const [roleOrder, setRoleOrder] = useState(() => savedRoleOrder(orderKey));
  const [draggedColumn, setDraggedColumn] = useState(null);
  const roleDrag = useRef(null);
  const positions = new Map(roleOrder.map((id, index) => [id, index]));
  const roles = [...(rolesRequest.data?.items || [])].sort((left, right) =>
    (positions.get(left.role_id) ?? roleOrder.length) - (positions.get(right.role_id) ?? roleOrder.length));
  const savedPermissions = JSON.stringify(rolesRequest.data?.items?.map(({ role_id, permissions }) => [role_id, permissions]));
  const [draftPerms, setDraftPerms] = useState({});
  const [addChoiceOpen, setAddChoiceOpen] = useState(false);
  const [roleModal, setRoleModal] = useState(null);
  const [assignRole, setAssignRole] = useState(null);
  const { pending, error, submit } = useSubmit();

  useEffect(() => {
    setDraftPerms({});
  }, [savedPermissions]);

  useEffect(() => () => cancelAnimationFrame(roleDrag.current?.frame), []);

  const usersById = new Map(users.map((user) => [user.user_id, user]));
  const deptsById = new Map(departments.map((dept) => [dept.department_id, dept]));
  const dirtyRoleIds = Object.keys(draftPerms);
  const draggedIndex = roles.findIndex((role) => role.role_id === draggedColumn?.source);

  function moveRole(source, target) {
    const ids = roles.map((role) => role.role_id);
    const from = ids.indexOf(source);
    const to = ids.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, source);
    setRoleOrder(ids);
    try {
      localStorage.setItem(orderKey, JSON.stringify(ids));
    } catch {
      // Keep the new order for the current view when browser storage is unavailable.
    }
  }

  function startRoleDrag(event, source) {
    if (roleDrag.current || !event.isPrimary || event.button !== 0) return;
    const grip = event.currentTarget;
    const row = grip.closest("tr");
    grip.setPointerCapture(event.pointerId);
    roleDrag.current = {
      pointerId: event.pointerId,
      source,
      target: source,
      startX: event.clientX,
      x: event.clientX,
      viewport: grip.closest(".perm-table-wrap"),
      label: row.firstElementChild,
      columns: [...row.querySelectorAll("[data-role-column]")],
    };
  }

  function updateRoleDrag(autoScroll = true) {
    const drag = roleDrag.current;
    const bounds = drag.viewport.getBoundingClientRect();
    const right = bounds.left + drag.viewport.clientWidth;
    const left = Math.min(drag.label.getBoundingClientRect().right, right - 1);
    const x = Math.min(Math.max(drag.x, left), right - 1);
    const edge = Math.min(36, (right - left) / 3);
    if (autoScroll) {
      const previous = drag.viewport.scrollLeft;
      const step = x < left + edge ? -12 : x > right - edge ? 12 : 0;
      drag.viewport.scrollLeft += step;
      if (drag.viewport.scrollLeft !== previous) {
        drag.frame = requestAnimationFrame(() => {
          drag.frame = null;
          updateRoleDrag();
        });
      }
    }
    const column = drag.columns.find((item) => x < item.getBoundingClientRect().right) || drag.columns.at(-1);
    const target = column.dataset.roleColumn;
    if (target !== drag.target) {
      drag.target = target;
      if (autoScroll) setDraggedColumn({ source: drag.source, target });
    }
  }

  function moveRolePointer(event) {
    const drag = roleDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    if (!drag.active) {
      if (Math.abs(drag.x - drag.startX) < 5) return;
      drag.active = true;
      setDraggedColumn({ source: drag.source, target: drag.source });
    }
    if (drag.frame == null) updateRoleDrag();
  }

  function endRoleDrag(event, commit = false) {
    const drag = roleDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    cancelAnimationFrame(drag.frame);
    if (commit && drag.active) {
      drag.x = event.clientX;
      updateRoleDrag(false);
      moveRole(drag.source, drag.target);
    }
    roleDrag.current = null;
    setDraggedColumn(null);
  }

  function moveRoleWithKeyboard(event, index) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const target = roles[index + step];
    if (!target) return;
    const grip = event.currentTarget;
    moveRole(roles[index].role_id, target.role_id);
    requestAnimationFrame(() => {
      grip.focus({ preventScroll: true });
      grip.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  function rolePermissions(role) {
    return draftPerms[role.role_id] || expandPermissions(role.permissions);
  }

  function handleToggle(role, permKey, checked) {
    if (!canManage || role.is_system) return;
    const current = rolePermissions(role);
    const next = togglePermissionWithCascade(current, permKey, checked);
    setDraftPerms((prev) => ({ ...prev, [role.role_id]: next }));
  }

  function handleSaveAll() {
    submit(async () => {
      for (const roleId of dirtyRoleIds) {
        const role = roles.find((item) => item.role_id === roleId);
        if (!role || role.is_system) continue;
        await api(`/api/org/roles/${roleId}`, {
          method: "PATCH",
          body: {
            name: role.name,
            description: role.description || "",
            permissions: draftPerms[roleId],
          },
        });
      }
      setDraftPerms({});
      onRolesChanged();
      toast("Права доступа сохранены");
    });
  }

  return (
    <section className="panel panel-pad form-stack perm-section" aria-label="Матрица прав доступа">
      <div className="perm-toolbar">
        <div>
          <h2 className="perm-title">Права доступа и роли</h2>
          <p className="muted">У директора и администратора всегда полный доступ. Права нескольких ролей складываются.</p>
        </div>
        {canManage && dirtyRoleIds.length > 0 && (
          <div className="form-actions">
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => setDraftPerms({})}>
              Сбросить
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={handleSaveAll}>
              Сохранить изменения ({dirtyRoleIds.length})
            </button>
          </div>
        )}
      </div>

      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <RequestState request={rolesRequest} empty={!roles.length ? "Ролей пока нет" : ""} />

      {roles.length > 0 && (
        <PermissionTableViewport>
          <table className="perm-table">
            <thead>
              <tr>
                <th className="perm-sticky-col">Право доступа</th>
                {roles.map((role, index) => (
                  <th key={role.role_id} scope="col" className="perm-role-col" data-role-column={role.role_id}
                    data-drag-state={draggedColumn?.source === role.role_id ? "source"
                      : draggedColumn?.target === role.role_id ? (index < draggedIndex ? "before" : "after") : undefined}>
                    <div className="perm-role-col-inner">
                      <div className={`perm-role-pill ${role.is_system ? "is-system" : ""}`} title={role.description || undefined}>
                        {roles.length > 1 && <button type="button" className="btn btn-ghost btn-icon btn-sm perm-role-grip"
                          title="Перетащить столбец или нажать ←/→"
                          aria-label={`Переместить столбец · ${role.name}`} aria-keyshortcuts="ArrowLeft ArrowRight"
                          onPointerDown={(event) => startRoleDrag(event, role.role_id)} onPointerMove={moveRolePointer}
                          onPointerUp={(event) => endRoleDrag(event, true)}
                          onPointerCancel={endRoleDrag} onLostPointerCapture={endRoleDrag}
                          onKeyDown={(event) => moveRoleWithKeyboard(event, index)}>
                          <Icon name="grip" size={15} />
                        </button>}
                        <span>{role.name}</span>
                        {!role.is_system && canManage && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon btn-sm"
                            aria-label={`Настроить роль ${role.name}`}
                            title="Переименовать или удалить роль"
                            onClick={() => setRoleModal({ mode: "edit", role })}
                          >
                            <Icon name="settings" size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </th>
                ))}
                {canManage && (
                  <th className="perm-add-col" rowSpan={2}>
                    <button
                      type="button"
                      className="perm-add-role-btn"
                      aria-label="Добавить роль"
                      title="Создать или скопировать роль"
                      onClick={() => setAddChoiceOpen(true)}
                    >
                      <Icon name="plus" size={15} />
                    </button>
                  </th>
                )}
              </tr>
              <tr className="perm-assign-row">
                <th className="perm-sticky-col muted">Сотрудники и отделы</th>
                {roles.map((role) => {
                  const assignedDepts = (role.department_ids || []).map((id) => deptsById.get(id)).filter(Boolean);
                  const assignedUsers = (role.user_ids || []).map((id) => usersById.get(id)).filter(Boolean);
                  const totalAssigned = assignedDepts.length + assignedUsers.length;
                  return (
                    <td key={role.role_id} className="perm-assign-cell">
                      <div className="perm-assign-wrap">
                        {assignedUsers.slice(0, 3).map((user) => (
                          <EmployeeLink key={user.user_id} user={user} variant="avatar" size={24} />
                        ))}
                        {assignedDepts.slice(0, 2).map((dept) => (
                          <span key={dept.department_id} className="badge" title={`Отдел: ${dept.name}`}>
                            {dept.name}
                          </span>
                        ))}
                        {totalAssigned > 3 && (
                          <span className="muted perm-assign-more">+{totalAssigned - 3}</span>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            className="perm-assign-btn"
                            aria-label={`Назначить сотрудников и отделы · ${role.name}`}
                            title="Привязать сотрудников или отделы"
                            onClick={() => setAssignRole(role)}
                          >
                            <Icon name="plus" size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {PERMISSION_SECTIONS.map((section) => (
                <SectionRows
                  key={section.id}
                  section={section}
                  roles={roles}
                  canManage={canManage}
                  rolePermissions={rolePermissions}
                  onToggle={handleToggle}
                />
              ))}
            </tbody>
          </table>
        </PermissionTableViewport>
      )}

      {addChoiceOpen && (
        <Modal title="Добавить роль" onClose={() => setAddChoiceOpen(false)}>
          <div className="org-type-grid">
            <button
              type="button"
              className="org-type-card"
              onClick={() => {
                setAddChoiceOpen(false);
                setRoleModal({ mode: "create" });
              }}
            >
              <span className="org-type-icon"><Icon name="plus" size={20} /></span>
              <span className="org-type-copy">
                <strong>Создать роль</strong>
                <span className="muted">Новая роль с базовым набором прав</span>
              </span>
            </button>
            {roles.length > 0 && (
              <button
                type="button"
                className="org-type-card"
                onClick={() => {
                  setAddChoiceOpen(false);
                  setRoleModal({
                    mode: "copy",
                    copyFromId: roles.find((item) => !item.is_system)?.role_id || roles[0].role_id,
                  });
                }}
              >
                <span className="org-type-icon"><Icon name="users" size={20} /></span>
                <span className="org-type-copy">
                  <strong>Копировать из роли</strong>
                  <span className="muted">Взять за основу права существующей роли</span>
                </span>
              </button>
            )}
          </div>
        </Modal>
      )}
      {roleModal && (
        <RoleNameModal
          role={roleModal.mode === "edit" ? roleModal.role : null}
          roles={roles}
          initialCopyId={roleModal.copyFromId || ""}
          onClose={() => setRoleModal(null)}
          onSaved={onRolesChanged}
        />
      )}
      {assignRole && (
        <RoleAssignmentsModal
          role={assignRole}
          users={users}
          departments={departments}
          onClose={() => setAssignRole(null)}
          onSaved={onRolesChanged}
        />
      )}
    </section>
  );
}

function SectionRows({ section, roles, canManage, rolePermissions, onToggle }) {
  const restCols = roles.length + (canManage ? 1 : 0);
  return (
    <>
      <tr className="perm-group-row">
        <th className="perm-sticky-col perm-group-title">{section.title}</th>
        {restCols > 0 && <td className="perm-group-fill" colSpan={restCols} />}
      </tr>
      {section.items.map((item) => (
        <tr key={item.key} className="perm-item-row">
          <th className="perm-sticky-col perm-item-label">
            <div className="perm-item-label-inner">
              <span>{item.label}</span>
              <HelpTooltip text={item.help} />
            </div>
          </th>
          {roles.map((role) => {
            const perms = rolePermissions(role);
            const checked = Boolean(perms["*"] || perms[item.key]);
            const disabled = !canManage || role.is_system;
            return (
              <td key={role.role_id} className="perm-cell">
                <label className={`perm-switch ${disabled ? "is-disabled" : ""}`}>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`${role.name} · ${item.label}`}
                    checked={checked}
                    disabled={disabled}
                    onChange={(event) => onToggle(role, item.key, event.target.checked)}
                  />
                  <span className="perm-slider" />
                </label>
              </td>
            );
          })}
          {canManage && <td className="perm-add-cell" />}
        </tr>
      ))}
    </>
  );
}
