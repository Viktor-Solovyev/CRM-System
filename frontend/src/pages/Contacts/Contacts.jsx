import Directory from "./Directory";

export default function Contacts({ currentUser, viewMode, onViewModeChange }) {
  return <Directory type="contacts" currentUser={currentUser} viewMode={viewMode} onViewModeChange={onViewModeChange} />;
}
