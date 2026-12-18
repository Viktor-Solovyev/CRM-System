import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import Avatar from "../../components/Avatar/Avatar";
import { EmployeeLink } from "../Profile/EmployeeCard";
import Icon from "../../components/Icon/Icon";
import Modal from "../../components/Modal/Modal";
import SearchInput from "../../components/SearchInput/SearchInput";
import { useSubmit } from "../../hooks/useSubmit";
import { toast } from "../../utils/toast";

const employeeCount = new Intl.PluralRules("ru");
const employeeForms = { one: "сотрудник", few: "сотрудника", many: "сотрудников", other: "сотрудника" };

const UNIT_TYPES = [
  {
    id: "department",
    title: "Отдел",
    description: "Основное подразделение, в котором работают сотрудники",
    icon: "users",
  },
  {
    id: "team",
    title: "Команда",
    description: "Сотрудники из разных отделов, которые временно работают вместе над новой задачей",
    icon: "target",
  },
];

const TRANSFER_MODES = [
  {
    id: "move",
    triggerLabel: "переведены из других отделов",
    title: "Переведены из других отделов",
    description: "Сотрудники будут удалены из всех отделов и переведены в этот",
  },
  {
    id: "add",
    triggerLabel: "добавлены как совместители",
    title: "Добавлены как совместители",
    description: "Сотрудники останутся во всех отделах, куда их добавили",
  },
];

function EmployeePicker({
  label,
  hint,
  users,
  selectedIds,
  multiple = false,
  addLabel = "+ Добавить",
  onToggle,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const selectedUsers = selectedIds
    .map((id) => users.find((user) => user.user_id === id))
    .filter(Boolean);
  const term = query.trim().toLocaleLowerCase("ru");
  const filteredUsers = users.filter((user) => (
    `${user.full_name} ${user.email}`.toLocaleLowerCase("ru").includes(term)
  ));

  return (
    <div className="org-picker" ref={rootRef}>
      <div className="org-picker-label">{label}</div>
      <div className="org-picker-box">
        <div className="org-picker-chips">
          {selectedUsers.map((user) => (
            <span className="org-chip" key={user.user_id}>
              <EmployeeLink user={user} size={20} />
              <button
                type="button"
                className="org-chip-remove"
                aria-label={`Убрать ${user.full_name}`}
                onClick={() => onToggle(user.user_id)}
              >
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
          {(multiple || !selectedUsers.length) && (
            <button
              type="button"
              className="link-btn org-picker-trigger"
              onClick={() => { setOpen((prev) => !prev); setQuery(""); }}
            >
              {addLabel}
            </button>
          )}
        </div>
        {open && (
          <div className="org-picker-popover" role="listbox" aria-label={label}>
            <SearchInput
              className="input-sm"
              aria-label="Найти сотрудника"
              value={query}
              autoFocus
              onChange={(event) => setQuery(event.target.value)}
            />
            <ul className="org-picker-list">
              {filteredUsers.map((user) => {
                const active = selectedIds.includes(user.user_id);
                return (
                  <li key={user.user_id}>
                    <button
                      type="button"
                      className={`org-picker-option ${active ? "is-selected" : ""}`}
                      onClick={() => {
                        onToggle(user.user_id);
                        if (!multiple) setOpen(false);
                      }}
                    >
                      <Avatar name={user.full_name} src={user.avatar} size={24} />
                      <span className="org-picker-option-text">
                        <strong>{user.full_name}</strong>
                        <span className="muted">{user.email}</span>
                      </span>
                      {active && <Icon name="check" size={14} />}
                    </button>
                  </li>
                );
              })}
              {!filteredUsers.length && <li className="org-picker-empty muted">Сотрудники не найдены</li>}
            </ul>
          </div>
        )}
      </div>
      {hint && <p className="org-picker-hint muted">{hint}</p>}
    </div>
  );
}

function TransferModeSelect({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const current = TRANSFER_MODES.find((item) => item.id === value) || TRANSFER_MODES[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <div className="org-transfer-row" ref={rootRef}>
      <span className="muted">Выбранные сотрудники будут:</span>
      <div className="org-transfer-control">
        <button
          type="button"
          className="link-btn org-transfer-trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span>{current.triggerLabel}</span>
          <Icon name="chevronDown" size={14} />
        </button>
        {open && (
          <div className="org-transfer-menu" role="listbox" aria-label="Способ добавления сотрудников">
            {TRANSFER_MODES.map((option) => {
              const selected = option.id === value;
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  key={option.id}
                  className={`org-transfer-option ${selected ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange(option.id);
                    setOpen(false);
                  }}
                >
                  <Icon name={option.id === "move" ? "logout" : "users"} size={16} className="org-transfer-icon" />
                  <span className="org-transfer-text">
                    <strong>{option.title}</strong>
                    <span className="muted">{option.description}</span>
                  </span>
                  {selected && <Icon name="check" size={14} className="org-transfer-check" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function WizardPreview({ parentName, unitType, name, headUser, memberCount }) {
  return (
    <aside className="org-wizard-preview" aria-label="Предпросмотр в структуре">
      <div className="org-wizard-preview-head muted">
        <span>Подразделение в структуре</span>
        <span className="org-parent-pill">
          <Icon name="building" size={13} />
          <strong>{parentName}</strong>
        </span>
      </div>
      <div className="org-preview-tree">
        <div className="org-preview-parent">{parentName}</div>
        <div className="org-preview-branch">
          <div className="org-card org-preview-card">
            <div className="org-card-head">
              <Icon name={unitType === "team" ? "target" : "users"} size={16} />
              <h2>{name.trim() || (unitType === "team" ? "Новая команда" : "Новый отдел")}</h2>
              {unitType === "team" && <span className="badge badge-accent">Команда</span>}
            </div>
            <div className="org-card-lead">
              {headUser && <EmployeeLink user={headUser} variant="avatar" size={27} />}
              <div>
                <span className="muted">Руководитель</span>
                <strong>{headUser ? <EmployeeLink user={headUser} variant="name" /> : "Не назначен"}</strong>
              </div>
            </div>
            <div className="org-preview-foot muted">
              <span>Подчинённые:</span>
              <span className="badge">{memberCount} {employeeForms[employeeCount.select(memberCount)]}</span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}

export default function DepartmentWizard({ initialParentId = null, departments, users, onSaved, onClose }) {
  const [step, setStep] = useState(0);
  const [unitType, setUnitType] = useState("department");
  const [parentId, setParentId] = useState(initialParentId || "");
  const [editingParent, setEditingParent] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [headUserId, setHeadUserId] = useState("");
  const [memberIds, setMemberIds] = useState([]);
  const [transferMode, setTransferMode] = useState("move");
  const [transferTouched, setTransferTouched] = useState(false);
  const [stepError, setStepError] = useState("");
  const { pending, error, submit } = useSubmit();

  const close = () => { if (!pending) onClose(); };
  const activeUsers = users.filter((user) => user.is_active !== false);
  const parentDept = parentId ? departments.find((department) => department.department_id === parentId) : null;
  const parentName = parentDept?.name || "Компания";
  const headUser = headUserId ? activeUsers.find((user) => user.user_id === headUserId) || null : null;
  const unitNoun = unitType === "team" ? "команды" : "отдела";

  function chooseUnitType(nextType) {
    setUnitType(nextType);
    if (!transferTouched) setTransferMode(nextType === "team" ? "add" : "move");
  }

  function goToEmployeesStep() {
    if (name.trim().length < 2) {
      setStepError(`Введите название ${unitNoun} (минимум 2 символа).`);
      return;
    }
    setStepError("");
    setStep(2);
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    if (step === 1) {
      goToEmployeesStep();
      return;
    }
    if (name.trim().length < 2) {
      setStep(1);
      setStepError(`Введите название ${unitNoun} (минимум 2 символа).`);
      return;
    }
    submit(async () => {
      const department = await api("/api/org/departments", {
        method: "POST",
        body: {
          name: name.trim(),
          description: description.trim(),
          unit_type: unitType,
          parent_id: parentId || null,
          head_user_id: headUserId || null,
          member_ids: memberIds,
          transfer_mode: transferMode,
        },
      });
      onSaved(department);
      onClose();
      toast(unitType === "team" ? "Команда создана" : "Отдел создан");
    });
  }

  if (step === 0) {
    return (
      <Modal
        title="Добавить в структуру"
        onClose={close}
        footer={(
          <>
            <button type="button" className="btn" onClick={close}>Отмена</button>
            <button type="button" className="btn btn-primary" onClick={() => setStep(1)}>Продолжить</button>
          </>
        )}
      >
        <div className="form-stack">
          <p className="muted">Выберите, что вы хотите добавить в «{parentName}»</p>
          <div className="org-type-grid" role="radiogroup" aria-label="Тип подразделения">
            {UNIT_TYPES.map((option) => {
              const selected = unitType === option.id;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  key={option.id}
                  className={`org-type-card ${selected ? "is-selected" : ""}`}
                  onClick={() => chooseUnitType(option.id)}
                >
                  <span className="org-type-icon"><Icon name={option.icon} size={22} /></span>
                  <span className="org-type-copy">
                    <strong>{option.title}</strong>
                    <span className="muted">{option.description}</span>
                  </span>
                  {selected && <Icon name="check" size={16} className="org-type-check" />}
                </button>
              );
            })}
          </div>
        </div>
      </Modal>
    );
  }

  const displayError = stepError || error;

  return (
    <Modal
      title={unitType === "team" ? "Создание команды" : "Создание отдела"}
      onClose={close}
    >
      <form className="form-stack org-wizard-form" onSubmit={handleFormSubmit}>
        <nav className="org-wizard-steps" aria-label="Шаги создания">
          <button
            type="button"
            className={`org-wizard-step ${step === 1 ? "is-active" : ""}`}
            onClick={() => { setStepError(""); setStep(1); }}
          >
            Данные
          </button>
          <Icon name="chevronRight" size={14} />
          <button
            type="button"
            className={`org-wizard-step ${step === 2 ? "is-active" : ""}`}
            onClick={goToEmployeesStep}
          >
            Сотрудники
          </button>
        </nav>

        <div className="org-wizard-layout">
          <div className="form-stack org-wizard-main">
            {step === 1 ? (
              <>
                <div className="field">
                  <label>Вышестоящий отдел</label>
                  <div className="org-parent-box">
                    <span className="org-parent-pill">
                      <Icon name={parentId ? "users" : "building"} size={14} />
                      <span>{parentName}</span>
                    </span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setEditingParent((prev) => !prev)}
                    >
                      {editingParent ? "Скрыть" : "+ Изменить"}
                    </button>
                  </div>
                  {editingParent && (
                    <select
                      className="select select-sm"
                      aria-label="Вышестоящий отдел"
                      value={parentId}
                      onChange={(event) => {
                        setParentId(event.target.value);
                        setEditingParent(false);
                      }}
                    >
                      <option value="">Компания (корень)</option>
                      {departments.map((department) => (
                        <option key={department.department_id} value={department.department_id}>
                          {department.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <label className="field">
                  <span>Название</span>
                  <input
                    className="input"
                    value={name}
                    minLength={2}
                    maxLength={150}
                    autoFocus
                    placeholder={unitType === "team" ? "Введите название команды" : "Введите название отдела"}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (stepError) setStepError("");
                    }}
                  />
                </label>

                <label className="field">
                  <span>Описание</span>
                  <textarea
                    className="textarea"
                    value={description}
                    maxLength={1000}
                    placeholder={unitType === "team" ? "Введите описание команды" : "Введите описание отдела"}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <EmployeePicker
                  label="Руководитель"
                  hint="Возглавит подразделение и будет отображаться сверху"
                  users={activeUsers}
                  selectedIds={headUserId ? [headUserId] : []}
                  addLabel="+ Добавить"
                  onToggle={(uid) => {
                    const nextHead = headUserId === uid ? "" : uid;
                    setHeadUserId(nextHead);
                    if (nextHead) setMemberIds((prev) => prev.filter((id) => id !== nextHead));
                  }}
                />

                <EmployeePicker
                  label="Подчинённые"
                  users={activeUsers.filter((user) => user.user_id !== headUserId)}
                  selectedIds={memberIds}
                  multiple
                  addLabel="+ Добавить"
                  onToggle={(uid) => {
                    setMemberIds((prev) => (
                      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
                    ));
                  }}
                />

                <div className="org-transfer-wrap">
                  <TransferModeSelect
                    value={transferMode}
                    onChange={(mode) => {
                      setTransferMode(mode);
                      setTransferTouched(true);
                    }}
                  />
                </div>
              </>
            )}
          </div>

          <WizardPreview
            parentName={parentName}
            unitType={unitType}
            name={name}
            headUser={headUser}
            memberCount={memberIds.length}
          />
        </div>

        {displayError && <p className="notice notice-error" role="alert">{displayError}</p>}

        <div className="form-actions company-editor-actions">
          <button
            type="button"
            className="btn company-editor-delete"
            disabled={pending}
            onClick={() => {
              setStepError("");
              setStep((prev) => Math.max(0, prev - 1));
            }}
          >
            Назад
          </button>
          {step === 1 ? (
            <button
              key="wizard-next"
              type="button"
              className="btn btn-primary"
              onClick={(event) => {
                event.preventDefault();
                goToEmployeesStep();
              }}
            >
              Продолжить
            </button>
          ) : (
            <button key="wizard-submit" type="submit" className="btn btn-primary" disabled={pending}>
              {unitType === "team" ? "Создать команду" : "Создать отдел"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
