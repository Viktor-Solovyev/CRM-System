import { can } from "../../api/client";

const SECTIONS = [
  { id: "direct", label: "Личные", title: "Личные диалоги", icon: "contacts" },
  { id: "group", label: "Группы", title: "Групповые чаты", icon: "users" },
  {
    id: "deals",
    label: "Сделки",
    title: "Чаты сделок",
    icon: "deals",
    check: (user) => can(user, "pipelines.view") || can(user, "deals.work_own") || can(user, "deals.view_department") || can(user, "deals.view_subdepartments") || can(user, "deals.view_all"),
  },
  { id: "tasks", label: "Задачи", title: "Чаты задач", icon: "tasks" },
];

export function messengerSections(user) {
  return SECTIONS.filter((section) => !section.check || section.check(user));
}
