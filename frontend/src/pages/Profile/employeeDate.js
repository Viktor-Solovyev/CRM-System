const ageForms = { one: "год", few: "года", many: "лет", other: "лет" };
const ageRules = new Intl.PluralRules("ru");
const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "long", timeZone: "UTC" });

export function ageLabel(value, today = new Date()) {
  if (!value) return "";
  const [year, month, day] = value.split("-").map(Number);
  const currentMonth = today.getMonth() + 1;
  const birthdayAhead = currentMonth < month || (currentMonth === month && today.getDate() < day);
  const age = today.getFullYear() - year - Number(birthdayAhead);
  return age >= 0 ? `${age} ${ageForms[ageRules.select(age)]}` : "";
}

export function birthDateLabel(value) {
  return value ? dateFormat.format(new Date(`${value}T00:00:00Z`)) : "";
}

export function todayInputDate(today = new Date()) {
  return [today.getFullYear(), today.getMonth() + 1, today.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}
