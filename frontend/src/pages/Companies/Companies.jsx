import Directory from "../Contacts/Directory";

export default function Companies({ currentUser }) {
  return <Directory type="companies" currentUser={currentUser} />;
}
