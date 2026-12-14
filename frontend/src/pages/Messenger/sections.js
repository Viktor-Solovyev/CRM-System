import { can } from "../../api/client";

const SECTIONS = [
  { id: "direct", label: "Личные", title: "Личные диалоги", icon: "contacts" },
  { id: "group", label: "Группы", title: "Групповые чаты", icon: "users" },
  { id: "deals", label: "Сделки", title: "Чаты сделок", icon: "deals", permission: "deals.view" },
  { id: "tasks", label: "Задачи", title: "Чаты задач", icon: "tasks", permission: "tasks.view" },
];

export function messengerSections(user) {
  return SECTIONS.filter((section) => !section.permission || can(user, section.permission));
}
