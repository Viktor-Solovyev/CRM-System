import { ageLabel, birthDateLabel } from "./employeeDate";

function FactValue({ field, value, renderPerson }) {
  if (value === null) return <span className="muted">{field.empty}</span>;
  switch (field.type) {
    case "email":
      return <a href={`mailto:${value}`}>{value}</a>;
    case "url":
      return /^https?:\/\//i.test(value)
        ? <a href={value} target="_blank" rel="noreferrer">{value.replace(/^https?:\/\//i, "")}</a>
        : value;
    case "date":
      return <>{birthDateLabel(value)} {field.id === "birth_date" && <span className="muted">· {ageLabel(value)}</span>}</>;
    case "registered":
      return birthDateLabel(value.slice(0, 10));
    case "tags":
      return <div className="profile-tags">{value.map((tag) => <span key={tag} className="badge">{tag}</span>)}</div>;
    case "names":
      return value.map(({ name }) => name).join(", ");
    case "people":
      return <div className="profile-people">{value.map((person) => (
        <span key={person.user_id}>{renderPerson ? renderPerson(person) : person.full_name}</span>
      ))}</div>;
    default:
      return <span className={field.type === "textarea" ? "preserve-lines" : undefined}>{value}</span>;
  }
}

export default function ProfileFacts({ facts, section, renderPerson }) {
  if (!facts.length) return null;
  return (
    <dl className={`profile-facts profile-facts-${section}`}>
      {facts.map(({ field, value }) => (
        <div key={field.id} className="profile-fact">
          <dt>{field.label}</dt>
          <dd><FactValue field={field} value={value} renderPerson={renderPerson} /></dd>
        </div>
      ))}
    </dl>
  );
}
