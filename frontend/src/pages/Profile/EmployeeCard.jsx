import { createContext, useContext, useState } from "react";
import Avatar from "../../components/Avatar/Avatar";
import Icon from "../../components/Icon/Icon";
import Modal from "../../components/Modal/Modal";
import RequestState from "../../components/RequestState/RequestState";
import { useApiResource } from "../../hooks/useApiResource";
import UserAssignments from "../Company/UserAssignments";
import ProfileFacts from "./ProfileFacts";
import { profileFactsFor, profileSections, publicSections } from "./profileFields";
import "./Profile.css";

const EmployeeCardContext = createContext(null);

export function EmployeeCardProvider({ children, canManage, onAssignmentsChanged }) {
  const [card, setCard] = useState(null);
  return (
    <EmployeeCardContext.Provider value={(employee, preview = false) => setCard({ employee, preview })}>
      {children}
      {card && <EmployeeCard key={card.employee.user_id} employee={card.employee}
        canManage={canManage && !card.preview} onAssignmentsChanged={onAssignmentsChanged}
        onClose={() => setCard(null)} />}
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

export function EmployeePreviewButton({ user }) {
  const open = useContext(EmployeeCardContext);
  return <button type="button" className="btn" aria-haspopup="dialog" onClick={() => open(user, true)}>Как видят коллеги</button>;
}

function EmployeeCard({ employee, canManage, onAssignmentsChanged, onClose }) {
  const [editingAssignments, setEditingAssignments] = useState(false);
  const request = useApiResource(`/api/users/${encodeURIComponent(employee.user_id)}`);
  const user = request.data;
  const canEdit = canManage && user?.is_active;
  return (
    <>
      <Modal title={`Профиль · ${user?.full_name || employee.full_name || "Сотрудник"}`} onClose={onClose}>
        <div className="form-stack employee-card-content">
          <RequestState request={request} />
          {user && <>
            <div className="employee-summary">
              <Avatar name={user.full_name} src={user.avatar} size={56} />
              <div className="employee-summary-info">
                <h3>{user.full_name}</h3>
                {user.is_active === false && <span className="badge badge-danger">Деактивирован</span>}
              </div>
              {canEdit && <button type="button" className="btn btn-sm employee-assignments-button" aria-haspopup="dialog"
                onClick={() => setEditingAssignments(true)}>
                <Icon name="settings" size={15} />Изменить роли и отделы
              </button>}
            </div>
            <div className="employee-card-sections">
              {publicSections.map((section) => {
                const facts = profileFactsFor(user, section);
                return facts.length > 0 && <section key={section} className="employee-card-section">
                  <h3>{profileSections[section].title}</h3>
                  <ProfileFacts facts={facts} section={section} renderPerson={(person) => <EmployeeLink user={person} variant="name" />} />
                </section>;
              })}
            </div>
          </>}
        </div>
      </Modal>
      {canEdit && editingAssignments && <UserAssignments user={user} onClose={() => setEditingAssignments(false)}
        onSaved={(updated) => {
          request.reload();
          onAssignmentsChanged(updated);
        }} />}
    </>
  );
}
