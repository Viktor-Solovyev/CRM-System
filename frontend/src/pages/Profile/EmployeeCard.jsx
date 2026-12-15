import { createContext, useContext, useState } from "react";
import Avatar from "../../components/Avatar/Avatar";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import { ageLabel, birthDateLabel } from "./employeeDate";
import "./Profile.css";

const EmployeeCardContext = createContext(null);

export function EmployeeCardProvider({ children }) {
  const [employee, setEmployee] = useState(null);
  return (
    <EmployeeCardContext.Provider value={setEmployee}>
      {children}
      {employee && <EmployeeCard key={employee.user_id} employee={employee} onClose={() => setEmployee(null)} />}
    </EmployeeCardContext.Provider>
  );
}

export function EmployeeLink({ user, variant = "both", size = 32 }) {
  const open = useContext(EmployeeCardContext);
  const name = user?.full_name || "Сотрудник";
  const content = <>
    {variant !== "name" && <Avatar name={name} src={user?.avatar} size={size} />}
    {variant !== "avatar" && <span>{name}</span>}
  </>;
  if (!user?.user_id || !open) return <span className="employee-identity">{content}</span>;
  return (
    <button type="button" className="employee-identity employee-link"
      aria-label={`Профиль · ${name}`} aria-haspopup="dialog"
      onClick={() => open(user)}>
      {content}
    </button>
  );
}

export function EmployeeLabels({ user }) {
  return (
    <div className="employee-labels">
      {(user.roles || []).map((role) => <span key={role.role_id} className="badge badge-accent">{role.name}</span>)}
      {(user.departments || []).map((dept) => <span key={dept.department_id} className="badge">{dept.name}</span>)}
      {user.is_active === false && <span className="badge badge-danger">Деактивирован</span>}
    </div>
  );
}

function EmployeeCard({ employee, onClose }) {
  const request = useApiResource(`/api/users/${encodeURIComponent(employee.user_id)}`);
  const user = request.data;
  return (
    <Modal title={`Профиль · ${user?.full_name || employee.full_name || "Сотрудник"}`} onClose={onClose}>
      <div className="form-stack">
        <RequestState request={request} />
        {user && <>
          <div className="employee-summary">
            <Avatar name={user.full_name} src={user.avatar} size={56} />
            <div>
              <h3>{user.full_name}</h3>
              {user.position && <p className="muted">{user.position}</p>}
              <EmployeeLabels user={user} />
            </div>
          </div>
          <dl className="employee-facts">
            <div><dt>Рабочий email</dt><dd><a href={`mailto:${user.email}`}>{user.email}</a></dd></div>
            {user.work_phone && <div><dt>Рабочий телефон</dt><dd>{user.work_phone}</dd></div>}
            {user.birth_date && <>
              <div><dt>Дата рождения</dt><dd>{birthDateLabel(user.birth_date)}</dd></div>
              <div><dt>Возраст</dt><dd>{ageLabel(user.birth_date)}</dd></div>
            </>}
          </dl>
          {user.about && <section className="employee-about">
            <h3>О себе</h3>
            <p className="preserve-lines">{user.about}</p>
          </section>}
        </>}
      </div>
    </Modal>
  );
}
