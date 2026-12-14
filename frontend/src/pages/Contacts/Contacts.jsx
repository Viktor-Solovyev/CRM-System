import Directory from "./Directory";

export default function Contacts({ currentUser }) {
  return <Directory type="contacts" currentUser={currentUser} />;
}
