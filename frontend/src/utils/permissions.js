export const PERMISSION_IMPLICATIONS = {
  "tasks.work_all": [
    "tasks.work_subdepartments",
    "tasks.work_department",
    "tasks.work_own",
    "tasks.view_all",
    "tasks.view_subdepartments",
    "tasks.view_department",
  ],
  "tasks.work_subdepartments": ["tasks.work_own", "tasks.view_subdepartments"],
  "tasks.work_department": ["tasks.work_own", "tasks.view_department"],
  "tasks.view_all": ["tasks.view_subdepartments", "tasks.view_department"],
  "boards.work": ["boards.create", "boards.view"],
  "boards.create": ["boards.view"],
  "pipelines.work": ["pipelines.view"],
  "deals.work_all": [
    "deals.work_subdepartments",
    "deals.work_department",
    "deals.work_own",
    "deals.view_all",
    "deals.view_subdepartments",
    "deals.view_department",
  ],
  "deals.work_subdepartments": ["deals.work_own", "deals.view_subdepartments"],
  "deals.work_department": ["deals.work_own", "deals.view_department"],
  "deals.view_all": ["deals.view_subdepartments", "deals.view_department"],
  "contacts.work": ["contacts.view"],
  "org.manage": ["users.invite"],
};

export const LEGACY_PERMISSION_MAP = {
  "deals.view": ["deals.view_all", "pipelines.view"],
  "deals.edit": ["deals.work_own"],
  "deals.edit_all": ["deals.work_all"],
  "pipelines.manage": ["pipelines.work"],
  "contacts.edit": ["contacts.work"],
  "tasks.view": ["boards.view"],
  "tasks.create": ["tasks.work_own"],
  "tasks.boards.manage": ["boards.work", "tasks.work_all"],
};

export const PERMISSION_SECTIONS = [
  {
    id: "tasks",
    title: "Задачи",
    items: [
      { key: "tasks.view_department", label: "Просмотр задач своего отдела" },
      { key: "tasks.view_subdepartments", label: "Просмотр задач дочерних отделов" },
      { key: "tasks.view_all", label: "Просмотр всех задач" },
      {
        key: "tasks.work_own",
        label: "Работа со своими задачами",
        help: "Включает добавление задач, а также редактирование и удаление своих задач.",
      },
      {
        key: "tasks.work_department",
        label: "Работа с задачами своего отдела",
        help: "Включает добавление, редактирование и удаление задач сотрудников своего отдела.",
      },
      {
        key: "tasks.work_subdepartments",
        label: "Работа с задачами дочерних отделов",
        help: "Включает добавление, редактирование и удаление задач сотрудников дочерних отделов.",
      },
      {
        key: "tasks.work_all",
        label: "Работа со всеми задачами",
        help: "Включает добавление, редактирование и удаление любых задач компании.",
      },
      {
        key: "tasks.assign_other_departments",
        label: "Постановка задач сотрудникам других отделов",
        help: "Если выключено — задачи можно ставить только себе, своему отделу и своим дочерним отделам.",
      },
    ],
  },
  {
    id: "boards",
    title: "Доски задач",
    items: [
      { key: "boards.view", label: "Просмотр открытых досок" },
      {
        key: "boards.create",
        label: "Создание досок задач",
        help: "Включает создание открытых и закрытых досок, настройку колонок, приглашение участников и удаление своих досок.",
      },
      {
        key: "boards.work",
        label: "Управление всеми открытыми досками",
        help: "Полное управление любыми открытыми досками компании. Полный доступ также открывает все закрытые доски.",
      },
    ],
  },
  {
    id: "pipelines",
    title: "Воронки сделок",
    items: [
      { key: "pipelines.view", label: "Просмотр воронок" },
      {
        key: "pipelines.work",
        label: "Работа с воронками",
        help: "Включает добавление, редактирование стадий и удаление воронок.",
      },
    ],
  },
  {
    id: "deals",
    title: "Сделки",
    items: [
      { key: "deals.view_department", label: "Просмотр сделок своего отдела" },
      { key: "deals.view_subdepartments", label: "Просмотр сделок дочерних отделов" },
      { key: "deals.view_all", label: "Просмотр всех сделок" },
      {
        key: "deals.work_own",
        label: "Работа со своими сделками",
        help: "Включает добавление, редактирование и удаление своих сделок.",
      },
      {
        key: "deals.work_department",
        label: "Работа со сделками своего отдела",
        help: "Включает добавление, редактирование и удаление сделок своего отдела.",
      },
      {
        key: "deals.work_subdepartments",
        label: "Работа со сделками дочерних отделов",
        help: "Включает добавление, редактирование и удаление сделок дочерних отделов.",
      },
      {
        key: "deals.work_all",
        label: "Работа со всеми сделками",
        help: "Включает добавление, редактирование, удаление любых сделок и смену ответственного.",
      },
    ],
  },
  {
    id: "contacts",
    title: "Клиенты и организации",
    items: [
      { key: "contacts.view", label: "Просмотр клиентов и организаций" },
      {
        key: "contacts.work",
        label: "Работа с клиентами и организациями",
        help: "Включает добавление, редактирование, обезличивание и удаление клиентов и организаций.",
      },
    ],
  },
  {
    id: "company",
    title: "Компания и права",
    items: [
      { key: "users.invite", label: "Приглашение сотрудников" },
      {
        key: "org.manage",
        label: "Управление компанией и правами",
        help: "Включает добавление, редактирование и удаление отделов, команд, назначений и ролей.",
      },
    ],
  },
];

export function expandPermissions(perms) {
  if (!perms || typeof perms !== "object") return {};
  const expanded = {};
  for (const [key, value] of Object.entries(perms)) {
    expanded[key] = Boolean(value);
  }
  if (expanded["*"]) {
    expanded["*"] = true;
    return expanded;
  }
  const queue = Object.keys(expanded).filter((key) => expanded[key]);
  const seen = new Set(queue);
  while (queue.length) {
    const key = queue.shift();
    const targets = [
      ...(LEGACY_PERMISSION_MAP[key] || []),
      ...(PERMISSION_IMPLICATIONS[key] || []),
    ];
    for (const target of targets) {
      expanded[target] = true;
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return expanded;
}

export function togglePermissionWithCascade(currentPerms, key, checked) {
  const next = expandPermissions(currentPerms);
  if (checked) {
    next[key] = true;
    return expandPermissions(next);
  }
  next[key] = false;
  // Снимаем все более широкие права, которые автоматически включают key
  let changed = true;
  while (changed) {
    changed = false;
    for (const [broader, implied] of Object.entries(PERMISSION_IMPLICATIONS)) {
      if (next[broader] && implied.some((child) => !next[child])) {
        next[broader] = false;
        changed = true;
      }
    }
  }
  return next;
}
