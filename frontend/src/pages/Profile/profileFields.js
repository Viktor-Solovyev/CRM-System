export const profileSections = {
  work: {
    title: "Работа",
    icon: "building",
    fields: [
      { id: "position", label: "Должность", max: 120, main: true, fixed: true, empty: "Не указана" },
      { id: "departments", label: "Отделы и команды", type: "names", fixed: true, empty: "Не назначены" },
      { id: "roles", label: "Роли", type: "names", fixed: true, empty: "Не назначены" },
      { id: "managers", label: "Руководители", type: "people" },
      { id: "office", label: "Офис", max: 120 },
      { id: "hired_on", label: "Дата приёма на работу", type: "date" },
      { id: "registered_at", label: "В CRM с", type: "registered" },
    ],
  },
  contacts: {
    title: "Контакты",
    icon: "contacts",
    fields: [
      { id: "email", label: "Рабочий email", type: "email", fixed: true },
      { id: "work_phone", label: "Рабочий телефон", type: "tel", max: 40, main: true },
      { id: "mobile_phone", label: "Мобильный телефон", type: "tel", max: 40 },
      { id: "extension", label: "Внутренний номер", type: "tel", max: 20 },
    ],
  },
  links: {
    title: "Ссылки и мессенджеры",
    icon: "link",
    fields: [
      { id: "telegram", label: "Telegram", type: "url" },
      { id: "teams", label: "Microsoft Teams", type: "url" },
      { id: "zoom", label: "Zoom", type: "url" },
      { id: "website", label: "Сайт", type: "url" },
      { id: "linkedin", label: "LinkedIn", type: "url" },
    ],
  },
  personal: {
    title: "Личное",
    icon: "clock",
    fields: [
      { id: "nickname", label: "Никнейм", max: 60 },
      { id: "birth_date", label: "Дата рождения", type: "date", main: true },
      { id: "city", label: "Город", max: 100 },
      { id: "region", label: "Регион", max: 100 },
      { id: "languages", label: "Языки", type: "tags", max: 250 },
    ],
  },
  story: {
    title: "Обо мне",
    icon: "chat",
    fields: [{ id: "about", label: "О себе", type: "textarea", max: 1000, main: true }],
  },
  skills: {
    title: "Навыки",
    icon: "target",
    fields: [{ id: "skills", label: "Навыки", type: "tags", max: 400 }],
  },
  interests: {
    title: "Интересы",
    icon: "users",
    fields: [{ id: "interests", label: "Интересы", type: "tags", max: 400 }],
  },
  documents: {
    title: "Данные для документов",
    icon: "list",
    fields: [
      { id: "document_name", label: "ФИО для документов", max: 200 },
      { id: "employee_number", label: "Табельный номер", max: 60 },
      { id: "contract_number", label: "Номер договора", max: 80 },
      { id: "document_note", label: "Заметка", type: "textarea", max: 1000 },
    ],
  },
};

export const publicSections = ["work", "contacts", "links", "personal", "story", "skills", "interests"];
export const selectableFields = Object.values(profileSections).flatMap(({ fields }) => fields.filter((field) => !field.fixed));

export function fieldsFor(profile, section) {
  const selected = profile.profile_fields ?? [];
  return profileSections[section].fields.filter(({ id, fixed }) => fixed || selected.includes(id));
}

export function fieldValue(profile, id) {
  return profile[id] ?? profile.profile_data?.[id] ?? "";
}

export function profileFactsFor(profile, section) {
  return fieldsFor(profile, section).flatMap((field) => {
    const stored = fieldValue(profile, field.id);
    const value = field.type === "tags"
      ? [...new Set(stored.split(/[,;\n]/).map((tag) => tag.trim()).filter(Boolean))]
      : stored;
    const filled = typeof value === "string" ? value.trim().length : value.length;
    return filled || field.empty ? [{ field, value: filled ? value : null }] : [];
  });
}

export function isEditable(field) {
  return !["email", "names", "people", "registered"].includes(field.type);
}
