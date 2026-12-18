import { expect, test } from "@playwright/test";
import { crmFixture } from "./crm-fixture.js";

test("приглашение сотрудника и сохранение всех назначений", async ({ page, browser }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/company");
  await page.getByRole("button", { name: "Пригласить сотрудника", exact: true }).click();
  const invitationDialog = page.getByRole("dialog", { name: "Пригласить сотрудника" });
  await expect(invitationDialog.getByRole("navigation").getByRole("button")).toHaveText(["Почта/SMS", "Ссылка"]);
  await invitationDialog.getByRole("button", { name: "Ссылка", exact: true }).click();
  await expect(invitationDialog.getByRole("link", { name: /invite\/invite-1/ })).toBeVisible();
  expect(fixture.data.invites.get("invite-1")).toMatchObject({ channel: "link", email: null, expires_hours: 72 });
  await invitationDialog.getByRole("combobox", { name: "Срок действия" }).selectOption("168");
  await expect(invitationDialog.getByRole("button", { name: "Скопировать ссылку" })).toHaveCount(0);
  await page.getByRole("button", { name: "Выбрать отделы и роли", exact: true }).click();
  await page.getByRole("checkbox", { name: "Менеджер", exact: true }).check();
  await page.getByRole("checkbox", { name: "Юрист", exact: true }).check();
  await page.getByRole("checkbox", { name: "Продажи", exact: true }).check();
  await page.getByRole("button", { name: "Создать ссылку" }).click();
  const invite = invitationDialog.getByRole("link", { name: /invite\/invite-2/ });
  await expect(invite).toBeVisible();
  expect(fixture.data.invites.get("invite-2")).toMatchObject({
    channel: "link", email: null, expires_hours: 168, role_ids: ["manager", "lawyer"], department_ids: ["sales"],
  });
  const context = await browser.newContext();
  try {
    const recipient = await context.newPage();
    await fixture.setup(recipient, null);
    await recipient.goto(await invite.getAttribute("href"));
    await recipient.getByRole("textbox", { name: "Рабочий Email" }).fill("new@demo.example");
    await recipient.getByRole("textbox", { name: "ФИО" }).fill("Новый сотрудник");
    await recipient.getByLabel("Придумайте пароль", { exact: false }).fill("DemoExamplePass-2026");
    await recipient.getByRole("button", { name: "Активировать аккаунт" }).click();
    await expect(recipient).toHaveURL(/\/deals$/);
    await page.reload();
    await page.getByRole("button", { name: "Сотрудники", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: "Новый сотрудник" });
    await row.getByRole("button", { name: "Назначения" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("checkbox", { name: "Юрист" })).toBeChecked();
    await dialog.getByRole("checkbox", { name: "Продажи", exact: true }).uncheck();
    await dialog.getByRole("checkbox", { name: "Поддержка", exact: true }).check();
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    await expect(row).toContainText("Поддержка");
    await page.reload();
    await expect(row).toContainText("Менеджер");
    await expect(row).toContainText("Юрист");
    await expect(row).toContainText("Поддержка");
    expect(fixture.data.users.at(-1).department_ids).toEqual(["support"]);
  } finally {
    await context.close();
  }
});

test("смена канала доставки и активация SMS-приглашения с базовым доступом", async ({ page, browser, baseURL }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/company");
  await page.getByRole("button", { name: "Пригласить сотрудника", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Пригласить сотрудника" });
  await dialog.getByRole("textbox", { name: "Рабочий email", exact: true }).fill("mail@demo.example");
  await dialog.getByRole("button", { name: "SMS", exact: true }).click();
  await expect(dialog.getByRole("textbox")).toHaveCount(1);
  await dialog.getByRole("textbox", { name: "Номер телефона", exact: true }).fill("+15550101010");
  await dialog.getByRole("button", { name: "Почта", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Рабочий email", exact: true })).toHaveValue("mail@demo.example");
  await dialog.getByRole("button", { name: "SMS", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Номер телефона", exact: true })).toHaveValue("+15550101010");
  await dialog.getByRole("button", { name: "Отправить приглашение", exact: true }).click();
  await expect(dialog.getByText("SMS принято к отправке.")).toBeVisible();
  expect(fixture.data.invites.get("invite-1")).toMatchObject({ channel: "sms", phone: "+15550101010", email: null, role_ids: ["basic"] });

  const recipientContext = await browser.newContext({ baseURL });
  try {
    const recipient = await recipientContext.newPage();
    await fixture.setup(recipient, null);
    await recipient.goto("/invite/invite-1");
    await recipient.getByRole("textbox", { name: "Рабочий Email" }).fill("sms@demo.example");
    await recipient.getByLabel("ФИО", { exact: true }).fill("Новый сотрудник");
    await recipient.getByLabel(/Придумайте пароль/).fill("DemoExamplePass-2026");
    await recipient.getByRole("button", { name: "Активировать аккаунт" }).click();
    await expect(recipient).toHaveURL(/\/deals$/);
    expect(fixture.data.users.at(-1)).toMatchObject({ email: "sms@demo.example", role_ids: ["basic"], department_ids: [] });
  } finally {
    await recipientContext.close();
  }
});

test("письмо для самостоятельной регистрации сотрудника с базовым доступом", async ({ page, browser, baseURL }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/company?tab=employees");
  await page.getByRole("button", { name: "Пригласить сотрудника", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Пригласить сотрудника" });
  await expect(dialog.locator("input")).toHaveCount(1);
  await dialog.getByRole("textbox", { name: "Рабочий email", exact: true }).fill("invited@demo.example");
  await dialog.getByRole("button", { name: "Отправить приглашение", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Письмо принято к отправке.");
  const invitation = fixture.data.requests.find((entry) => entry.body?.basic_access);
  expect(invitation.body).toEqual({ channel: "email", email: "invited@demo.example", basic_access: true });
  expect(fixture.data.users).toHaveLength(2);

  const context = await browser.newContext({ baseURL });
  try {
    const recipient = await context.newPage();
    await fixture.setup(recipient, null);
    await recipient.goto("/invite/invite-1");
    await expect(recipient.getByText("Активация доступа для invited@demo.example")).toBeVisible();
    await recipient.getByLabel("ФИО", { exact: true }).fill("Анна Соколова");
    await recipient.getByLabel(/Придумайте пароль/).fill("InviteExamplePass-2026");
    await recipient.getByRole("button", { name: "Активировать аккаунт" }).click();
    await expect(recipient).toHaveURL(/\/deals$/);
    const employee = fixture.data.users.at(-1);
    expect(employee).toMatchObject({ email: "invited@demo.example", full_name: "Анна Соколова", role_ids: ["basic"], department_ids: [] });
    expect(employee.permissions["*"]).toBeUndefined();
    expect(employee.permissions["org.manage"]).toBeUndefined();
    expect(employee.permissions["tasks.work_own"]).toBe(true);
  } finally {
    await context.close();
  }
});

test("карточка задачи на доске, движение со статусом и восстановление фокуса", async ({ page }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/tasks/boards");
  await page.getByRole("button", { name: /Продажи · задачи/ }).click();
  await expect(page).toHaveURL(/\/tasks\/boards\/board-1$/);
  const card = page.getByRole("button", { name: /Собрать смету/ });
  await card.click();
  let dialog = page.getByRole("dialog", { name: "Собрать смету" });
  await dialog.getByRole("button", { name: "Чат задачи" }).click();
  await dialog.getByRole("textbox", { name: "Сообщение в чат задачи" }).fill("Смета почти готова");
  await dialog.getByRole("button", { name: "Отправить" }).click();
  await expect(dialog.getByText("Смета почти готова")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();
  const column = (name) => page.locator(".kanban-col").filter({ has: page.getByText(name, { exact: true }) });
  await column("К выполнению").locator("[draggable]").dragTo(column("Готово").locator("header"));
  await expect(column("Готово").getByRole("button", { name: /Собрать смету/ })).toBeVisible();
  expect(fixture.data.tasks[0]).toMatchObject({ column_id: "done", status: "done" });

  await page.reload();
  await column("Готово").getByRole("button", { name: /Собрать смету/ }).click();
  dialog = page.getByRole("dialog", { name: "Собрать смету" });
  await expect(dialog.getByText("Готово", { exact: true })).toBeVisible();
  await expect(dialog.locator(".text-danger")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Вернуть в работу" }).click();
  await expect(dialog.getByText("В работе", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(column("В работе").getByRole("button", { name: /Собрать смету/ })).toBeVisible();
  fixture.data.overrides.push((method, url) => method === "GET" && url.pathname === "/api/users"
    ? { status: 500, json: { detail: "Справочник недоступен" } } : null);
  await page.getByRole("button", { name: "Мои задачи", exact: true }).click();
  await page.getByRole("button", { name: "Собрать смету", exact: true }).click();
  await page.getByRole("button", { name: "Чат задачи" }).click();
  await expect(page.getByText("Смета почти готова")).toBeVisible();
});

test("категории задач, превью досок, приглашения в закрытую доску и вкладка Сотрудники", async ({ page }) => {
  const fixture = crmFixture();
  fixture.data.boards.push({
    board_id: "board-open",
    name: "Открытый бэклог",
    visibility: "public",
    accent_color: "#3fbe94",
    creator_id: "admin",
    member_ids: ["admin"],
    members: [{ user_id: "admin", board_role: "owner" }],
    columns: fixture.data.boards[0].columns,
  });
  fixture.data.boards.push({
    board_id: "board-secret",
    name: "Секретная доска",
    visibility: "private",
    accent_color: "#ef4444",
    creator_id: "admin",
    member_ids: ["admin"],
    members: [{ user_id: "admin", board_role: "owner" }],
    columns: fixture.data.boards[0].columns,
  });

  await fixture.setup(page, "staff");
  await page.goto("/tasks/my");
  // Обычный сотрудник (staff без tasks.view_*) не видит вкладку Сотрудники в меню
  await expect(page.getByRole("button", { name: "Сотрудники", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Доски", exact: true }).click();
  await expect(page.getByRole("img", { name: "Превью доски Открытый бэклог" })).toBeVisible();
  await expect(page.getByText("Секретная доска")).toHaveCount(0);
  await page.locator("article", { hasText: "Открытый бэклог" }).getByRole("button", { name: "Вступить" }).click();
  expect(fixture.data.boards[1].member_ids).toContain("staff");

  // Администратор видит 5 вкладок, крошки с названием доски, шестерёнку, добавление/перемещение колонок
  await fixture.setup(page, "admin");
  await page.goto("/tasks/my");
  await expect(page.getByRole("button", { name: "Сотрудники", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Создать доску", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Создать задачу", exact: true })).toBeVisible();
  const doneCategory = page.locator(".task-cat-panel", { hasText: "Завершённые недавно" });
  await expect(doneCategory.getByRole("button", { name: "Завершённые недавно" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Канбан", exact: true }).click();
  await expect(page.locator(".kanban-col")).toHaveCount(4);

  await page.getByRole("button", { name: "Сотрудники", exact: true }).click();
  await expect(page.getByRole("button", { name: /Демо Менеджер/ })).toBeVisible();

  await page.goto("/tasks/boards/board-1");
  await expect(page.locator(".crumbs")).toContainText("Задачи / Доски");
  await expect(page.locator(".crumbs")).toContainText("Продажи · задачи");
  await expect(page.getByRole("button", { name: "Настройки доски", exact: true })).toBeVisible();
  await page.getByPlaceholder("Название колонки…").fill("Тестирование");
  await page.getByRole("button", { name: "+ Добавить колонку" }).click();
  await expect(page.locator(".kanban-col-head", { hasText: "Тестирование" })).toBeVisible();
  await page.getByRole("button", { name: "Вернуться назад", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/boards$/);
});

test("при конфликте взятия ролевой задачи список обновляется", async ({ page, browser, baseURL }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  const context = await browser.newContext({ baseURL });
  try {
    const colleague = await context.newPage();
    await fixture.setup(colleague, "staff");
    await Promise.all([page.goto("/tasks/my"), colleague.goto("/tasks/my")]);
    const take = (tab) => tab.locator("article", { hasText: "Задача менеджера" }).getByRole("button", { name: "Взять в работу" });
    await expect(take(page)).toBeEnabled();
    await expect(take(colleague)).toBeEnabled();
    await take(colleague).click();
    await expect(take(colleague)).toHaveCount(0);
    await take(page).click();
    await expect(page.getByText("Задачу уже взял другой сотрудник")).toBeVisible();
    await expect(take(page)).toHaveCount(0);
    expect(fixture.data.tasks[1].taken_by_user_id).toBe("staff");
  } finally {
    await context.close();
  }
});

test("редактирование сделки, URL, задачи сделки и закрытие", async ({ page }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/deals/all?q=Оборудование");
  await page.getByRole("button", { name: "Оборудование для офиса", exact: true }).click();
  await expect(page).toHaveURL(/\/deals\/deal-1$/);
  const dialog = page.getByRole("dialog", { name: "Оборудование для офиса" });
  await expect(dialog.getByText("Ирина Лебедева")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Открыть договор" })).toHaveAttribute("href", "https://example.com/contract");
  await dialog.getByRole("button", { name: "Редактировать сделку" }).click();
  await dialog.getByRole("spinbutton", { name: "Сумма" }).fill("1600.50");
  await dialog.getByRole("combobox", { name: "Ответственный" }).selectOption("staff");
  await dialog.getByRole("button", { name: "Сохранить" }).click();
  await expect(dialog.getByText(/1\s600,5/)).toBeVisible();
  await expect(dialog.getByText("Демо Менеджер", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Редактировать сделку" }).click();
  await dialog.getByRole("spinbutton", { name: "Сумма" }).fill("99");
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(dialog.getByText(/1\s600,5/)).toBeVisible();

  await dialog.getByRole("button", { name: "Задачи", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Собрать смету" })).toBeVisible();
  await dialog.getByRole("button", { name: "+ Задача по сделке" }).click();
  await dialog.getByRole("textbox", { name: "Название задачи" }).fill("Отправить смету");
  await dialog.getByRole("combobox", { name: "Исполнитель", exact: true }).selectOption("staff");
  await dialog.getByRole("button", { name: "Создать задачу", exact: true }).click();
  await dialog.getByRole("button", { name: "Отправить смету" }).click();
  const task = page.getByRole("dialog", { name: "Отправить смету" });
  await expect(task.getByText("Демо Менеджер")).toBeVisible();
  expect(fixture.data.tasks.at(-1)).toMatchObject({ deal_id: "deal-1", assignee_user_id: "staff" });
  await page.keyboard.press("Escape");

  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(page).toHaveURL(/\/deals\/all\?q=/);
  await expect(page.getByRole("searchbox", { name: "Поиск сделок" })).toHaveValue("Оборудование");
  await expect(page.getByRole("row").filter({ hasText: "Оборудование для офиса" })).toContainText(/1\s600,5/);
  await page.getByRole("button", { name: "Воронки сделок" }).click();
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("button", { name: "Основная воронка", exact: true }).click();
  await page.getByRole("button", { name: "Список", exact: true }).click();
  await page.getByRole("button", { name: "Оборудование для офиса", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Новая стадия" }).selectOption("won");
  await dialog.getByRole("button", { name: "Перенести" }).click();
  await expect(dialog.getByText("Успех", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "История" }).click();
  await expect(dialog.getByText("Новая → Успех")).toBeVisible();
});

test("контакты и реквизиты сохраняются целиком, дубли открываются", async ({ page }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/contacts");
  await page.getByRole("button", { name: "Лебедева Ирина Петровна" }).click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "Редактировать" }).click();
  await details.getByRole("textbox", { name: "Телефон", exact: true }).fill("+70000012345");
  await details.getByRole("button", { name: "Сохранить" }).click();
  await expect(details.getByText("+70000012345", { exact: true })).toBeVisible();
  expect(fixture.data.contacts[0]).toMatchObject({ extra_phone: "+70001110000", company_id: "company-1", middle_name: "Петровна", pdn_consent: true });
  await details.getByRole("button", { name: "Закрыть" }).click();

  await page.getByRole("button", { name: "+ Новый клиент" }).click();
  const create = page.getByRole("dialog", { name: "Новый клиент" });
  await create.getByRole("textbox", { name: "Имя", exact: true }).fill("Анна");
  await create.getByRole("textbox", { name: "Телефон", exact: true }).fill("+70000012345");
  await create.getByRole("button", { name: "Создать", exact: true }).click();
  await create.getByRole("button", { name: "Лебедева Ирина Петровна" }).click();
  await expect(page.getByRole("dialog", { name: "Лебедева Ирина Петровна" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(create.getByRole("textbox", { name: "Имя", exact: true })).toHaveValue("Анна");
  await create.getByRole("button", { name: "Сохранить всё равно" }).click();
  await expect(page.getByRole("button", { name: "Анна", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Лебедева Ирина Петровна" }).click();
  await details.getByRole("button", { name: "Обезличить", exact: true }).click();
  const anonymize = page.getByRole("dialog", { name: "Обезличивание контакта" });
  await anonymize.getByRole("button", { name: "Отмена" }).click();
  expect(fixture.data.contacts[0].is_anonymized).toBeUndefined();
  await details.getByRole("button", { name: "Обезличить", exact: true }).click();
  await anonymize.getByRole("button", { name: "Обезличить контакт" }).click();
  await expect(details.getByText("Контакт обезличен")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Анна", exact: true }).click();
  await details.getByRole("button", { name: "Удалить", exact: true }).click();
  const remove = page.getByRole("dialog", { name: "Удаление карточки" });
  await expect(remove.getByText("Анна", { exact: true })).toBeVisible();
  await remove.getByRole("button", { name: "Отмена" }).click();
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "Удалить", exact: true }).click();
  await remove.getByRole("button", { name: "Удалить карточку" }).click();
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Анна", exact: true })).toHaveCount(0);
  expect(fixture.data.contacts.some((contact) => contact.first_name === "Анна")).toBe(false);
  await page.goto("/companies");
  await page.getByRole("button", { name: "Маяк", exact: true }).click();
  await details.getByRole("button", { name: "Редактировать" }).click();
  await details.getByRole("textbox", { name: "Телефон" }).fill("+70009998877");
  await details.getByRole("button", { name: "Сохранить" }).click();
  await expect(details.getByText("+70009998877")).toBeVisible();
  expect(fixture.data.companies[0]).toMatchObject({ bank_account: "012345", signatory_basis: "Устав" });
});

test("сортировка справочников и воронки выполняется до разбиения на страницы", async ({ page }) => {
  const fixture = crmFixture();
  const contact = fixture.data.contacts[0];
  fixture.data.contacts.push(...Array.from({ length: 51 }, (_, i) => ({
    ...contact, contact_id: `contact-test-${i}`, last_name: i === 50 ? "Иванов" : "Петров",
  })));
  fixture.data.companies.push({ company_id: "alpha", name: "Альфа", inn: "900" });
  fixture.data.deals.push({ ...fixture.data.deals[0], deal_id: "staff-deal", title: "Запчасти", owner_id: "staff", amount: "1" });
  await fixture.setup(page);
  const firstRow = page.getByRole("table").locator("tbody tr").first();
  await page.goto("/contacts");
  await page.getByRole("button", { name: "Клиент", exact: true }).click();
  await expect(firstRow.getByRole("button")).toHaveText("Иванов Ирина Петровна");
  await expect(page.getByRole("columnheader", { name: "Клиент" })).toHaveAttribute("aria-sort", "ascending");
  await page.getByRole("button", { name: "Клиент", exact: true }).click();
  await expect(firstRow.getByRole("button")).toHaveText("Петров Ирина Петровна");
  await page.goto("/companies");
  await page.getByRole("button", { name: "Организация", exact: true }).click();
  await expect(firstRow.getByRole("button")).toHaveText("Альфа");
  await page.goto("/deals?view=list");
  await page.getByRole("button", { name: "Ответственный", exact: true }).click();
  await expect(firstRow.getByRole("button").first()).toHaveText("Оборудование для офиса");
  await page.getByRole("button", { name: "Ответственный", exact: true }).click();
  await expect(firstRow.getByRole("button").first()).toHaveText("Запчасти");
  await page.goto("/company?tab=employees");
  await page.getByRole("button", { name: "Сотрудник", exact: true }).click();
  await page.getByRole("button", { name: "Сотрудник", exact: true }).click();
  await expect(firstRow).toContainText("Демо Менеджер");
});

test("удалённый сотрудник возвращается из архива активным со сброшенными назначениями", async ({ page }) => {
  const fixture = crmFixture();
  fixture.data.users.find(({ user_id }) => user_id === "staff").is_active = false;
  await fixture.setup(page);
  await page.goto("/company?tab=employees");
  const employee = page.getByRole("row").filter({ hasText: "staff@demo.example" });
  const companyTabs = page.getByRole("navigation", { name: "Разделы компании" });
  await expect(employee).toContainText("Деактивирован");
  await expect(employee.getByRole("cell").nth(1)).toHaveText("Менеджер");
  await expect(employee.getByRole("cell").nth(2)).toHaveText("Продажи");
  await expect(companyTabs.getByRole("button", { name: "Архив удалённых" })).toHaveCount(0);
  await employee.getByRole("button", { name: "Удалить", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Удаление сотрудника" });
  await confirmation.getByRole("button", { name: "Удалить", exact: true }).click();
  const notice = page.getByText("Сотрудник удалён", { exact: true });
  await expect(notice).toBeVisible();
  expect((await notice.boundingBox()).y).toBeLessThan(60);
  await expect(employee).toHaveCount(0);
  await page.getByRole("button", { name: "Архив удалённых", exact: true }).click();
  await expect(companyTabs.getByRole("button", { name: "Сотрудники", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(employee).toBeVisible();
  const archived = fixture.data.users.find(({ user_id }) => user_id === "staff");
  expect(Date.parse(archived.expires_at) - Date.parse(archived.deleted_at)).toBe(7 * 86400000);
  await employee.getByRole("button", { name: "Восстановить" }).click();
  await expect(page.getByText("Сотрудник восстановлен", { exact: true })).toBeVisible();
  await expect(page.getByText("Архив пуст")).toBeVisible();
  await page.getByRole("button", { name: "К списку сотрудников", exact: true }).click();
  await expect(employee).toContainText("Активен");
  await expect(employee.getByRole("cell").nth(1)).toHaveText("—");
  await expect(employee.getByRole("cell").nth(2)).toHaveText("—");
  await expect(notice).toHaveCount(0, { timeout: 6000 });
});

test("карточки клиентов сохраняют поиск и открывают реквизиты с клавиатуры", async ({ page }) => {
  await crmFixture().setup(page);
  await page.goto("/contacts");
  const display = page.getByRole("group", { name: "Вид списка" });
  const search = page.getByRole("searchbox");
  await expect(display.getByRole("button", { name: "Таблица" })).toHaveAttribute("aria-pressed", "true");
  await search.fill("Лебедева");
  await display.getByRole("button", { name: "Карточки" }).click();
  const cards = page.getByRole("list", { name: "Карточки клиентов" });
  await expect(cards.getByRole("listitem")).toHaveCount(1);
  await expect(search).toHaveValue("Лебедева");
  await expect(cards.getByText("Маяк")).toBeVisible();
  await expect(cards.getByText("+70001112233")).toBeVisible();
  await expect(cards.getByText("contact@demo.example")).toBeVisible();
  const openContact = cards.getByRole("button", { name: "Лебедева Ирина Петровна", exact: true });
  await openContact.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Лебедева Ирина Петровна" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(openContact).toBeFocused();
  await display.getByRole("button", { name: "Таблица" }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(search).toHaveValue("Лебедева");
  await page.goBack();
  await expect(cards).toBeVisible();
  await page.reload();
  await expect(cards).toBeVisible();
});

test("редактирование воронки, отдела и участников доски по контракту", async ({ page }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/deals");
  await page.getByRole("button", { name: "Стадии", exact: true }).click();
  const settings = page.getByRole("dialog", { name: /Стадии/ });
  await settings.getByRole("textbox", { name: "Новая стадия" }).fill("Переговоры");
  await settings.getByRole("button", { name: "Добавить стадию" }).click();
  await expect(settings.getByText("Переговоры", { exact: true })).toBeVisible();
  await settings.getByRole("textbox", { name: "Новая стадия" }).fill("Подготовка");
  await settings.getByRole("button", { name: "Добавить стадию" }).click();
  await settings.getByRole("button", { name: "Редактировать стадию Подготовка" }).click();
  const editStage = page.getByRole("dialog", { name: /Редактирование стадии/ });
  await editStage.getByLabel("Название стадии").fill("Оценка");
  await editStage.getByRole("button", { name: "Сохранить" }).click();
  await settings.getByRole("button", { name: "Поднять стадию Оценка" }).click();
  await settings.getByRole("button", { name: "Сохранить порядок" }).click();
  await expect(settings.getByRole("button", { name: "Сохранить порядок" })).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Поднять стадию Оценка" })).toBeDisabled();
  expect(fixture.data.pipelines[0].stages.map((stage) => stage.name))
    .toEqual(["Новая", "Оценка", "Переговоры", "Успех", "Отказ"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Оборудование для офиса/ }).click();
  const deal = page.getByRole("dialog");
  await deal.getByRole("combobox", { name: "Новая стадия" }).selectOption({ label: "Переговоры" });
  await deal.getByRole("button", { name: "Перенести" }).click();
  await expect(deal.getByText("Переговоры", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Стадии", exact: true }).click();
  await settings.getByRole("button", { name: "Удалить стадию Переговоры" }).click();
  const deleteStage = page.getByRole("dialog", { name: "Удаление стадии" });
  await deleteStage.getByRole("button", { name: "Удалить стадию", exact: true }).click();
  await expect(deleteStage.getByRole("alert")).toContainText("Сначала перенесите сделки");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await page.goto("/company");
  await page.getByRole("button", { name: "Редактировать отдел Продажи" }).click();
  const dept = page.getByRole("dialog", { name: /Отдел · Продажи/ });
  await dept.getByRole("combobox", { name: "Руководитель" }).selectOption("staff");
  await dept.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("article", { name: "Продажи" }).getByText("Демо Менеджер", { exact: true })).toBeVisible();

  await page.goto("/tasks/boards/board-1");
  await page.getByRole("button", { name: "Участники", exact: true }).click();
  const members = page.getByRole("dialog", { name: /Участники/ });
  await members.getByRole("checkbox", { name: "Демо Менеджер" }).uncheck();
  await members.getByRole("button", { name: "Сохранить" }).click();
  await expect(members).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Участники", exact: true }).click();
  await expect(members.getByRole("checkbox", { name: "Демо Менеджер" })).not.toBeChecked();
  await expect(members.getByRole("checkbox", { name: "Демо Администратор" })).toBeChecked();
});

test("упоминание и отметка уведомления в двух сессиях, чат без дублей", async ({ page, browser, baseURL }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  const recipientContext = await browser.newContext({ baseURL });
  try {
    const recipient = await recipientContext.newPage();
    await fixture.setup(recipient, "staff");
    await recipient.goto("/deals");
    await expect(recipient.getByRole("button", { name: "Уведомления", exact: true })).toBeVisible();
    await page.goto("/deals/deal-1?tab=chat");
    const chat = page.getByRole("textbox", { name: "Сообщение в чат сделки" });
    await chat.fill("@");
    await page.getByRole("button", { name: "Демо Менеджер", exact: true }).click();
    await chat.press("End");
    await chat.pressSequentially("проверь смету");
    await page.getByRole("button", { name: "Отправить" }).click();
    await expect(page.getByText("@Демо Менеджер проверь смету", { exact: true })).toHaveCount(1);
    const unread = recipient.getByRole("button", { name: /Уведомления · непрочитанных 1/ });
    await unread.click();
    await recipient.getByRole("button", { name: /Демо Администратор упомянул вас в чате/ }).click();
    await expect(recipient).toHaveURL(/\/deals\/deal-1\?tab=chat$/);
    await expect(recipient.getByText("@Демо Менеджер проверь смету", { exact: true })).toBeVisible();
    await expect(recipient.getByRole("button", { name: "Уведомления", exact: true })).toBeVisible();
  } finally {
    await recipientContext.close();
  }
});

test("чат отменяет старый запрос и догружает переписку после подключения", async ({ page }) => {
  const fixture = crmFixture();
  fixture.data.deals.push({ ...fixture.data.deals[0], deal_id: "deal-2", title: "Поддержка офиса" });
  const path = (id) => `/api/chats/deal/${id}/messages`;
  const room = "deal:deal-2";
  const message = (id, body) => ({ message_id: id, body, author_name: "Коллега", created_at: new Date().toISOString() });
  fixture.data.messages[room] = [message("m-2", "Переписка второй сделки")];
  let releaseFirst;
  const firstResponse = new Promise((resolve) => { releaseFirst = resolve; });
  fixture.data.overrides.push(async (method, url) => {
    if (method !== "GET" || url.pathname !== path("deal-1")) return null;
    await firstResponse;
    return { status: 200, json: { items: [message("m-1", "Переписка первой сделки")] } };
  });
  await fixture.setup(page);
  await page.goto("/deals/deal-1");
  const matchesPath = (id) => (request) => new URL(request.url()).pathname === path(id);
  try {
    await Promise.all([page.waitForRequest(matchesPath("deal-1")), page.getByRole("button", { name: "Чат", exact: true }).click()]);
    await Promise.all([page.waitForEvent("requestfailed", matchesPath("deal-1")), page.keyboard.press("Escape")]);
    await page.getByRole("button", { name: "Поддержка офиса" }).click();
    await page.getByRole("button", { name: "Чат", exact: true }).click();
    await expect(page.getByText("Переписка второй сделки", { exact: true })).toBeVisible();
  } finally {
    releaseFirst();
  }
  await expect(page.getByText("Переписка первой сделки", { exact: true })).toHaveCount(0);
  await fixture.disconnectRoom(room);
  fixture.data.messages[room].push(message("m-3", "Сообщение за время разрыва"));
  await expect(page.getByText("Сообщение за время разрыва", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Переписка второй сделки", { exact: true })).toHaveCount(1);
});

test("101 сделка, быстрый поиск, узкий экран и светлая тема", async ({ page }) => {
  const fixture = crmFixture();
  const base = fixture.data.deals[0];
  fixture.data.deals = Array.from({ length: 101 }, (_, index) => ({ ...base,
    deal_id: `deal-${index + 1}`, title: `Сделка ${index + 1}`, currency: index % 2 ? "USD" : "RUB",
  }));
  fixture.data.overrides.push(async (method, url) => {
    if (method === "GET" && url.pathname === "/api/deals" && url.searchParams.get("q") === "старый") {
      await new Promise((done) => setTimeout(done, 700));
      return { status: 200, json: { items: [{ ...base, title: "Устаревший результат" }] } };
    }
    return null;
  });
  await fixture.setup(page);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto("/deals/all");
  const next = page.getByRole("button", { name: "Следующая" });
  await next.click();
  await next.click();
  await expect(page.getByRole("button", { name: "Сделка 101", exact: true })).toBeVisible();
  expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(390);
  await page.getByRole("button", { name: "Переключить тему" }).click();
  await expect(page.locator("body")).toHaveClass(/light-theme/);
  const search = page.getByRole("searchbox", { name: "Поиск сделок" });
  await Promise.all([
    page.waitForRequest((request) => new URL(request.url()).searchParams.get("q") === "старый"),
    search.fill("старый"),
  ]);
  await search.fill("Сделка 101");
  await expect(page.getByRole("button", { name: "Сделка 101", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Сделка 100", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(search).toHaveValue("Сделка 101");
  await page.goto("/deals?pipeline=sales-pipe");
  await expect(page.getByText(/На странице · .+₽.+USD/)).toBeVisible();
});

test("поиск сделок находит значения из всех столбцов", async ({ page }) => {
  const fixture = crmFixture();
  const [base] = fixture.data.deals;
  fixture.data.deals.push({
    ...base, deal_id: "supply", title: "Поставка", subject: "Инструменты", pipeline_name: "Розница",
    stage_name: "Переговоры", amount: "500000.50", deadline_at: "2026-02-15T12:00:00Z",
  });
  await fixture.setup(page);
  await page.goto("/deals/all");
  const search = page.getByRole("searchbox", { name: "Поиск сделок" });
  const results = page.getByRole("table").locator("tbody .row-title");
  for (const query of ["Поставка", "инструменты", "Розница", "переговоры", "500 000,50 ₽", "15.02.2026"]) {
    const response = page.waitForResponse((res) => new URL(res.url()).searchParams.get("q") === query);
    await search.fill(query);
    await response;
    await expect(results).toHaveText(["Поставка"]);
  }
});

test("сделки фильтруются после применения, сортируются по всему списку и сохраняют выбор при возврате", async ({ page }) => {
  const fixture = crmFixture();
  const [base] = fixture.data.deals;
  fixture.data.deals = Array.from({ length: 52 }, (_, index) => ({
    ...base, deal_id: `equipment-${index}`, title: `Оборудование ${index}`, amount: String(index),
  }));
  fixture.data.deals.push(
    { ...base, deal_id: "overdue", title: "Оборудование с просрочкой", owner_id: "staff", amount: "250",
      deadline_at: "2020-02-15T12:00:00Z" },
    { ...base, deal_id: "closed", title: "Оборудование закрыто", owner_id: "staff", amount: "300",
      stage_id: "won", stage_name: "Успех", stage_kind: "won", deadline_at: "2020-02-15T12:00:00Z",
      closed_at: "2020-02-16T12:00:00Z" },
  );
  await fixture.setup(page);
  await page.goto("/deals/all?q=Оборудование");
  await expect(page.getByRole("heading", { name: "Сделки", exact: true })).toBeVisible();
  const rows = page.getByRole("table").locator("tbody .row-title");
  await expect(rows).toHaveCount(50);
  await page.getByRole("button", { name: "Сумма", exact: true }).click();
  await expect(rows.first()).toHaveText("Оборудование 0");
  await page.getByRole("button", { name: "Сумма", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Сумма" })).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toHaveText("Оборудование закрыто");
  await page.getByRole("button", { name: "Следующая" }).click();
  await expect(rows).toHaveCount(4);
  const display = page.getByRole("group", { name: "Вид списка" });
  const cards = page.getByRole("list", { name: "Карточки сделок" });
  await display.getByRole("button", { name: "Карточки" }).click();
  await expect(cards.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByLabel("Сортировка сделок")).toHaveValue("amount:desc");
  await display.getByRole("button", { name: "Таблица" }).click();
  await expect(rows).toHaveCount(4);

  const filters = page.getByRole("button", { name: /^Фильтры/ });
  await filters.click();
  const dialog = page.getByRole("dialog", { name: "Фильтры сделок" });
  await dialog.getByLabel("Статус").selectOption("open");
  await dialog.getByLabel("Ответственный").selectOption("staff");
  await dialog.getByLabel("Воронка").selectOption("sales-pipe");
  await dialog.getByLabel("Стадия").selectOption("new");
  await dialog.getByLabel("Сумма от").fill("200");
  await dialog.getByLabel("Сумма до").fill("300");
  await dialog.getByLabel("Дедлайн с").fill("2020-02-15");
  await dialog.getByLabel("Дедлайн по").fill("2020-02-15");
  await dialog.getByLabel("Только просроченные").check();
  await expect(rows).toHaveCount(4);
  await dialog.getByRole("button", { name: "Применить" }).click();
  await expect(filters).toBeFocused();
  await expect(rows).toHaveText(["Оборудование с просрочкой"]);
  const filteredUrl = page.url();
  expect(Object.fromEntries(new URL(filteredUrl).searchParams)).toMatchObject({
    q: "Оборудование", status: "open", overdue: "true", pipeline_id: "sales-pipe",
    stage_id: "new", owner_id: "staff", amount_min: "200", amount_max: "300",
    deadline_from: "2020-02-15", deadline_to: "2020-02-15", sort_by: "amount", sort_dir: "desc",
  });
  await rows.first().click();
  await expect(page).toHaveURL(/\/deals\/overdue$/);
  await page.goBack();
  await expect(page).toHaveURL(filteredUrl);
  await expect(rows).toHaveText(["Оборудование с просрочкой"]);
  await page.reload();
  await expect(rows).toHaveText(["Оборудование с просрочкой"]);

  await page.setViewportSize({ width: 390, height: 640 });
  await page.getByRole("button", { name: "Переключить тему" }).click();
  await filters.click();
  await expect(dialog).toBeVisible();
  expect((await dialog.boundingBox()).width).toBe(370);
  await expect(dialog.getByRole("button", { name: "Применить" })).toBeInViewport();
  await dialog.getByLabel("Сумма от").fill("400");
  await dialog.getByRole("button", { name: "Применить" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Минимальная сумма больше максимальной.");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(filteredUrl);
  await filters.click();
  await expect(dialog.getByLabel("Сумма от")).toHaveValue("200");
  await dialog.getByRole("button", { name: "Сбросить" }).click();
  await dialog.getByLabel("Статус").selectOption("won");
  await dialog.getByRole("button", { name: "Применить" }).click();
  await expect(rows).toHaveText(["Оборудование закрыто"]);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: "Оборудование", status: "won", sort_by: "amount", sort_dir: "desc",
  });
  await display.getByRole("button", { name: "Карточки" }).click();
  await expect(cards.getByRole("listitem")).toHaveCount(1);
  await expect(cards.getByText("Успех")).toBeVisible();
  const card = cards.getByRole("button", { name: "Оборудование закрыто" });
  await page.getByLabel("Сортировка сделок").selectOption("deadline:asc");
  await card.click();
  await expect(page).toHaveURL(/\/deals\/closed$/);
  await page.getByRole("dialog", { name: "Оборудование закрыто" }).getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(card).toBeVisible();
  await expect(page.getByLabel("Сортировка сделок")).toHaveValue("deadline:asc");
  await display.getByRole("button", { name: "Таблица" }).click();
  await expect(page.getByRole("columnheader", { name: "Дедлайн" })).toHaveAttribute("aria-sort", "ascending");
  await expect(rows).toHaveText(["Оборудование закрыто"]);
});

test("ошибка сохранения оставляет черновик, а повторный щелчок не дублирует запрос", async ({ page }) => {
  const fixture = crmFixture();
  let failed = false;
  fixture.data.overrides.push(async (method, url) => {
    if (failed || method !== "PATCH" || url.pathname !== "/api/deals/deal-1") return null;
    failed = true;
    await new Promise((done) => setTimeout(done, 350));
    return { status: 400, json: { detail: "Сохранение отклонено" } };
  });
  await fixture.setup(page);
  await page.goto("/deals/deal-1");
  const dialog = page.getByRole("dialog", { name: "Оборудование для офиса" });
  await dialog.getByRole("button", { name: "Редактировать сделку" }).click();
  const sum = dialog.getByRole("spinbutton", { name: "Сумма" });
  await sum.fill("2323");
  const save = dialog.getByRole("button", { name: "Сохранить", exact: true });
  await save.dblclick();
  await expect(dialog.getByRole("alert")).toContainText("Сохранение отклонено");
  await expect(sum).toHaveValue("2323");
  await expect(save).toBeEnabled();
  expect(fixture.data.requests.filter((request) => request.method === "PATCH" && request.path === "/api/deals/deal-1")).toHaveLength(1);
  await save.click();
  await expect(dialog.getByText(/2\s323 ₽/)).toBeVisible();
  expect(fixture.data.requests.filter((request) => request.method === "PATCH" && request.path === "/api/deals/deal-1")).toHaveLength(2);
});

test("профиль сохраняет данные, карточка сотрудника учитывает видимость даты рождения", async ({ page }) => {
  const fixture = crmFixture();
  const [, employee] = fixture.data.users;
  Object.assign(employee, {
    birth_date: "1995-04-08", about: "Веду корпоративные продажи", position: "Менеджер по продажам",
    profile_fields: ["birth_date", "about", "position"],
  });
  fixture.data.overrides.push((method, url) => {
    if (method !== "GET" || url.pathname !== "/api/chats/messenger") return null;
    return { status: 200, json: { items: [{ chat_id: "room-1", kind: "direct", member_ids: ["admin", "staff"], unread_count: 0 }] } };
  });
  await fixture.setup(page);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Выбрать поля", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Выбор полей профиля" });
  for (const field of ["Дата рождения", "Рабочий телефон", "О себе"]) {
    await picker.getByRole("checkbox", { name: field, exact: true }).check();
  }
  await picker.getByRole("button", { name: "Сохранить выбор" }).click();
  await page.getByRole("button", { name: "Редактировать", exact: true }).click();
  await page.getByLabel("Дата рождения", { exact: true }).fill("1990-04-08");
  await expect(page.locator("#profile-age")).toHaveText(/\d+ (год|года|лет)/);
  await page.getByLabel("Должность").fill("Руководитель отдела");
  await page.getByLabel("Рабочий телефон").fill("+7 900 111-22-33");
  await page.getByLabel("О себе").fill("Помогаю с внедрением CRM");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Профиль обновлён")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Редактировать", exact: true }).click();
  await expect(page.getByLabel("О себе")).toHaveValue("Помогаю с внедрением CRM");
  await expect(page.getByLabel("Дата рождения", { exact: true })).toHaveValue("1990-04-08");
  await page.getByRole("checkbox", { name: "Показывать дату рождения и возраст коллегам" }).check();
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Профиль обновлён")).toBeVisible();

  await page.goto("/company?tab=employees");
  const employeeRow = page.getByRole("row").filter({ hasText: "staff@demo.example" });
  const employeeLinks = employeeRow.getByRole("button", { name: "Профиль · Демо Менеджер" });
  await employeeLinks.first().click();
  const employeeCard = page.getByRole("dialog", { name: "Профиль · Демо Менеджер" });
  await expect(employeeCard.getByText("Веду корпоративные продажи")).toBeVisible();
  await expect(employeeCard.getByText("Дата рождения")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await employeeLinks.last().click();
  await expect(employeeCard.getByText("Менеджер по продажам")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/deals");
  await page.getByRole("button", { name: "Профиль · Демо Администратор" }).click();
  const ownCard = page.getByRole("dialog", { name: "Профиль · Демо Администратор" });
  await expect(ownCard.getByText(/8 апреля 1990/)).toBeVisible();
  await expect(ownCard.getByText("+7 900 111-22-33")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);

  await page.goto("/messenger");
  const dialogs = page.getByRole("list", { name: "Диалоги" });
  await dialogs.getByRole("button", { name: "Профиль · Демо Менеджер", exact: true }).last().click();
  await expect(employeeCard.getByText("Менеджер по продажам")).toBeVisible();
  await page.keyboard.press("Escape");
  await dialogs.getByRole("button", { name: "Открыть диалог · Демо Менеджер", exact: true }).click();
  await expect(page.getByRole("region", { name: "Переписка" })).toBeVisible();
});

test("администратор меняет прямые назначения из карточки сотрудника", async ({ page, browser, baseURL }) => {
  const fixture = crmFixture();
  const [, staff] = fixture.data.users;
  Object.assign(staff, {
    position: "Специалист по работе с клиентами",
    role_ids: ["manager", "lawyer"], direct_role_ids: ["manager"], roles: fixture.data.roles.slice(0, 2),
    department_ids: ["sales", "support"], direct_department_ids: ["sales"], departments: fixture.data.departments,
    profile_fields: [],
  });
  await fixture.setup(page);
  await page.goto("/company?tab=employees");
  const row = page.getByRole("row").filter({ hasText: "staff@demo.example" });
  await row.getByRole("button", { name: "Профиль · Демо Менеджер", exact: true }).first().click();
  const card = page.getByRole("dialog", { name: "Профиль · Демо Менеджер", exact: true });
  await expect(card.getByText("Специалист по работе с клиентами", { exact: true })).toBeVisible();
  await expect(card.getByText("Менеджер, Юрист", { exact: true })).toBeVisible();
  await expect(card.getByText("Продажи, Поддержка", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Изменить роли и отделы" }).click();
  const assignments = page.getByRole("dialog", { name: "Назначения · Демо Менеджер" });
  await expect(assignments.getByRole("checkbox", { name: "Менеджер", exact: true })).toBeChecked();
  await expect(assignments.getByRole("checkbox", { name: "Продажи", exact: true })).toBeChecked();
  await expect(assignments.getByRole("checkbox", { name: "Юрист", exact: true })).not.toBeChecked();
  await expect(assignments.getByRole("checkbox", { name: "Поддержка", exact: true })).not.toBeChecked();
  await assignments.getByRole("checkbox", { name: "Менеджер", exact: true }).uncheck();
  await assignments.getByRole("checkbox", { name: "Базовый доступ", exact: true }).check();
  await assignments.getByRole("checkbox", { name: "Продажи", exact: true }).uncheck();
  await assignments.getByRole("checkbox", { name: "Поддержка", exact: true }).check();
  await assignments.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(assignments).toBeHidden();
  await expect(card).toBeVisible();
  await expect(card.getByText("Базовый доступ", { exact: true })).toBeVisible();
  await expect(card.getByText("Поддержка", { exact: true })).toBeVisible();
  await expect(row).toContainText("Базовый доступ");
  await expect(row).toContainText("Поддержка");
  const update = fixture.data.requests.find(({ path, method }) => path === "/api/org/users/staff/assignments" && method === "PUT");
  expect(update.body).toEqual({ role_ids: ["basic"], department_ids: ["support"] });
  await card.getByRole("button", { name: "Изменить роли и отделы" }).click();
  await expect(assignments.getByRole("checkbox", { name: "Базовый доступ", exact: true })).toBeChecked();
  await expect(assignments.getByRole("checkbox", { name: "Поддержка", exact: true })).toBeChecked();

  const context = await browser.newContext({ baseURL });
  try {
    const colleague = await context.newPage();
    await fixture.setup(colleague, "staff");
    await colleague.goto("/company?tab=employees");
    await colleague.getByRole("row").filter({ hasText: "admin@demo.example" })
      .getByRole("button", { name: "Профиль · Демо Администратор", exact: true }).first().click();
    const publicCard = colleague.getByRole("dialog", { name: "Профиль · Демо Администратор", exact: true });
    await expect(publicCard.getByRole("link", { name: "admin@demo.example", exact: true })).toBeVisible();
    await expect(publicCard.getByRole("button", { name: "Изменить роли и отделы" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("личный профиль обновляет фото, ФИО и выбранный никнейм для коллег", async ({ page, browser, baseURL }) => {
  const fixture = crmFixture();
  await fixture.setup(page, "staff");
  await page.goto("/profile");
  await page.getByRole("button", { name: "Выбрать поля", exact: true }).click();
  const fields = page.getByRole("dialog", { name: "Выбор полей профиля" });
  await fields.getByRole("checkbox", { name: "Никнейм" }).check();
  await fields.getByRole("button", { name: "Сохранить выбор" }).click();
  await page.getByRole("button", { name: "Изменить фото профиля" }).click();
  const editor = page.getByRole("dialog", { name: "Редактировать профиль" });
  await editor.getByRole("textbox", { name: "ФИО", exact: true }).fill("Анна Соколова");
  await editor.getByRole("textbox", { name: "Никнейм", exact: true }).fill("Регата");

  const largePhoto = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 560;
    canvas.height = 420;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(canvas.width, canvas.height);
    for (let offset = 0; offset < pixels.data.length; offset += 65536) {
      crypto.getRandomValues(pixels.data.subarray(offset, offset + 65536));
    }
    for (let index = 3; index < pixels.data.length; index += 4) pixels.data[index] = 255;
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const original = Buffer.from(largePhoto, "base64");
  expect(original.length).toBeGreaterThan(330_000);
  await editor.getByLabel("Фотография", { exact: true }).setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: original });
  await expect(editor.getByRole("img", { name: "Анна Соколова", exact: true })).toHaveAttribute("src", /^blob:/);
  await editor.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(editor).toBeHidden();

  const [, employee] = fixture.data.users;
  expect(employee.avatar).toMatch(/^data:image\/webp;base64,/);
  expect(employee.avatar.length).toBeLessThan(450_000);
  await page.reload();
  await expect(page.getByRole("main").getByRole("img", { name: "Анна Соколова", exact: true })).toHaveAttribute("src", employee.avatar);

  const context = await browser.newContext({ baseURL });
  try {
    const colleague = await context.newPage();
    await fixture.setup(colleague);
    await colleague.goto("/company?tab=employees");
    const row = colleague.getByRole("row").filter({ hasText: "staff@demo.example" });
    await expect(row.getByRole("img", { name: "Анна Соколова", exact: true })).toHaveAttribute("src", employee.avatar);
    await row.getByRole("button", { name: "Профиль · Анна Соколова", exact: true }).first().click();
    const card = colleague.getByRole("dialog", { name: "Профиль · Анна Соколова" });
    await expect(card.getByRole("img", { name: "Анна Соколова", exact: true })).toHaveAttribute("src", employee.avatar);
    await expect(card.getByText("Регата", { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("в своём профиле видны рабочие сведения и выбранные заполненные поля", async ({ page }) => {
  const fixture = crmFixture();
  Object.assign(fixture.data.users[0], {
    position: "Координатор проектов",
    roles: [fixture.data.roles[0]],
    departments: [fixture.data.departments[0]],
    work_phone: "+7 900 222-33-44",
  });
  await fixture.setup(page);
  await page.goto("/profile");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Демо Администратор" })).toBeVisible();
  await expect(main.getByRole("link", { name: "admin@demo.example" })).toBeVisible();
  for (const info of ["Координатор проектов", "Менеджер", "Продажи"]) {
    await expect(main.getByText(info, { exact: true })).toBeVisible();
  }
  await expect(main.getByText("+7 900 222-33-44", { exact: true })).toHaveCount(0);

  const overview = page.getByRole("button", { name: "Обзор", exact: true });
  await page.getByRole("button", { name: "Работа", exact: true }).click();
  const work = main.locator(".profile-block-work");
  await expect(work.getByText("Должность", { exact: true })).toBeVisible();
  await expect(work.getByText("Отделы и команды", { exact: true })).toBeVisible();
  await expect(work.getByText("Роли", { exact: true })).toBeVisible();
  await overview.click();

  const edit = page.getByRole("button", { name: "Редактировать", exact: true });
  const editor = page.getByRole("dialog", { name: "Редактировать профиль" });
  await edit.click();
  await expect(editor.getByRole("textbox", { name: "ФИО", exact: true })).toBeVisible();
  await expect(editor.getByRole("textbox", { name: "Должность", exact: true })).toHaveValue("Координатор проектов");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await expect(main.getByRole("heading", { name: "Оформление" })).toHaveCount(0);
  await page.getByRole("button", { name: "Переключить тему" }).click();
  await expect(page.locator("body")).toHaveClass(/light-theme/);
  await overview.click();

  const choose = page.getByRole("button", { name: "Выбрать поля", exact: true });
  await choose.click();
  const picker = page.getByRole("dialog", { name: "Выбор полей профиля" });
  const saveSelection = async () => {
    await picker.getByRole("button", { name: "Сохранить выбор" }).click();
    await expect(picker).toBeHidden();
  };
  await expect(picker.locator("input:checked")).toHaveCount(0);
  for (const field of ["Должность", "Отделы и команды", "Роли"]) {
    await expect(picker.getByRole("checkbox", { name: field, exact: true })).toHaveCount(0);
  }
  await picker.getByLabel("Навыки", { exact: true }).check();
  await picker.getByLabel("Город", { exact: true }).check();
  await picker.getByLabel("Табельный номер", { exact: true }).check();
  await saveSelection();
  await expect(main.getByRole("heading", { name: "Навыки", exact: true })).toHaveCount(0);
  await expect(main.getByText("Не заполнено")).toHaveCount(0);
  await edit.click();
  await expect(editor.getByRole("textbox", { name: "Город" })).toBeVisible();
  await expect(editor.getByRole("textbox", { name: "Рабочий телефон" })).toHaveCount(0);
  await editor.getByRole("textbox", { name: "Должность", exact: true }).fill("Ведущий координатор проектов");
  await editor.getByRole("textbox", { name: "Навыки", exact: true }).fill("CRM, SQL");
  await editor.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(main.getByText("SQL", { exact: true })).toBeVisible();
  await expect(main.getByText("Ведущий координатор проектов", { exact: true })).toBeVisible();
  await expect(main.getByText("Город", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Документы", exact: true }).click();
  await expect(page).toHaveURL(/tab=documents/);
  await expect(main.getByText("Табельный номер")).toHaveCount(0);
  await page.getByRole("button", { name: "Заполнить поля · Данные для документов" }).click();
  await page.getByLabel("Табельный номер", { exact: true }).fill("ВНУТР-042");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("ВНУТР-042", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Как видят коллеги" }).click();
  const preview = page.getByRole("dialog", { name: /Профиль · Демо Администратор/ });
  await expect(preview.getByText("SQL", { exact: true })).toBeVisible();
  for (const info of ["Ведущий координатор проектов", "Менеджер", "Продажи"]) {
    await expect(preview.getByText(info, { exact: true })).toBeVisible();
  }
  await expect(preview.getByText("ВНУТР-042")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await choose.click();
  await picker.getByLabel("Навыки", { exact: true }).uncheck();
  await saveSelection();
  await overview.click();
  await expect(main.getByText("SQL", { exact: true })).toHaveCount(0);
  await page.reload();
  await choose.click();
  await expect(picker.getByLabel("Навыки", { exact: true })).not.toBeChecked();
  await expect(picker.getByLabel("Город", { exact: true })).toBeChecked();
  await picker.getByLabel("Навыки", { exact: true }).check();
  await saveSelection();
  await expect(main.getByText("SQL", { exact: true })).toBeVisible();
  await edit.click();
  await editor.getByRole("textbox", { name: "Навыки", exact: true }).clear();
  await editor.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(main.getByRole("heading", { name: "Навыки", exact: true })).toHaveCount(0);
});

test("столбцы матрицы перемещаются вместе с правами и сохраняют порядок", async ({ page }) => {
  const fixture = crmFixture();
  fixture.data.roles.unshift({ role_id: "full", name: "Полный доступ", is_system: true, permissions: { "*": true } });
  await fixture.setup(page);
  await page.goto("/company?tab=roles");

  const matrix = page.getByRole("region", { name: "Матрица прав доступа" });
  const headers = matrix.locator("[data-role-column]");
  const grip = matrix.getByRole("button", { name: "Переместить столбец · Полный доступ" });
  const order = () => headers.evaluateAll((cells) => cells.map((cell) => cell.dataset.roleColumn));
  await expect.poll(order).toEqual(["full", "manager", "lawyer", "basic"]);
  const start = await grip.boundingBox();
  const target = await headers.nth(1).boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, start.y + start.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(order).toEqual(["manager", "full", "lawyer", "basic"]);

  await grip.press("ArrowRight");
  await expect.poll(order).toEqual(["manager", "lawyer", "full", "basic"]);
  const permission = matrix.getByRole("switch", { name: "Полный доступ · Работа со своими задачами", exact: true });
  await expect(permission).toBeChecked();
  expect(await permission.evaluate((input) => input.closest("td").cellIndex)).toBe(3);
  expect(fixture.data.requests.some(({ method }) => method === "PATCH")).toBe(false);
  await page.reload();
  await expect.poll(order).toEqual(["manager", "lawyer", "full", "basic"]);
});

test("полосы прокрутки матрицы начинаются за закреплёнными областями и синхронизированы с таблицей", async ({ page }) => {
  const fixture = crmFixture();
  fixture.data.roles.push(...Array.from({ length: 7 }, (_, index) => ({
    role_id: `role-${index}`, name: `Роль ${index + 1}`, permissions: {},
  })));
  await page.setViewportSize({ width: 1200, height: 540 });
  await fixture.setup(page);
  await page.goto("/company?tab=roles");

  const table = page.locator(".perm-table-wrap");
  const frame = page.locator(".perm-table-frame");
  const bar = page.getByRole("slider", { name: "Горизонтальная прокрутка ролей" });
  const verticalBar = page.getByRole("slider", { name: "Вертикальная прокрутка ролей" });
  const header = table.locator("thead");
  const frozenLabel = header.getByRole("columnheader", { name: "Право доступа" });
  const barBottom = () => bar.evaluate((input) => input.parentElement.getBoundingClientRect().bottom);
  await expect(bar).toBeInViewport();
  await expect.poll(barBottom).toBeCloseTo(540, 0);
  expect((await frame.boundingBox()).y + (await frame.boundingBox()).height).toBeGreaterThan(540);
  const labelBox = await frozenLabel.boundingBox();
  const headerBox = await header.boundingBox();
  expect((await bar.boundingBox()).x - labelBox.x - labelBox.width).toBeCloseTo(6, 0);
  expect((await verticalBar.boundingBox()).y - headerBox.y - headerBox.height).toBeCloseTo(4, 0);

  await bar.press("End");
  await expect.poll(() => table.evaluate((element) => element.scrollLeft))
    .toBe(Number(await bar.getAttribute("max")));
  await table.evaluate((element) => { element.scrollLeft = 64; });
  await expect(bar).toHaveValue("64");
  await verticalBar.press("End");
  await expect.poll(() => table.evaluate((element) => element.scrollTop))
    .toBe(Number(await verticalBar.getAttribute("max")));
  await table.evaluate((element) => { element.scrollTop = 96; });
  await expect(verticalBar).toHaveValue("96");
  await page.getByRole("main").evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const frameBottom = await frame.evaluate((element) => element.getBoundingClientRect().bottom);
  expect(frameBottom).toBeLessThan(540);
  await expect.poll(barBottom).toBeCloseTo(frameBottom - 1, 0);
});

test("формы создания используют общую ширину и помещаются на телефоне", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await crmFixture().setup(page);
  for (const [url, trigger, title] of [
    ["/tasks/boards/board-1", "Настройки доски", "Настройки · Продажи · задачи"],
    ["/contacts", "+ Новый клиент", "Новый клиент"],
    ["/company", "Пригласить сотрудника", "Пригласить сотрудника"],
    ["/messenger", "Новый диалог", "Новый диалог"],
  ]) {
    await page.goto(url);
    await page.getByRole("button", { name: trigger, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    await expect(dialog).toBeVisible();
    expect((await dialog.boundingBox()).width).toBe(960);
  }

  await page.setViewportSize({ width: 390, height: 520 });
  await page.goto("/tasks/boards/board-1");
  await page.getByRole("button", { name: "Настройки доски", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Настройки · Продажи · задачи" });
  const bounds = await dialog.boundingBox();
  expect(bounds.width).toBe(370);
  expect(bounds.height).toBeLessThanOrEqual(500);
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("button", { name: "Сохранить", exact: true })).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Закрыть", exact: true })).toBeInViewport();
});

test("вкладки заполняют рабочую область при сворачивании меню", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await crmFixture().setup(page);
  const sidebar = page.locator(".sidebar");
  const width = (locator) => locator.evaluate((element) => element.getBoundingClientRect().width);

  for (const [url, surface] of [
    ["/deals/all", ".data-table"],
    ["/deals", ".kanban-col"],
    ["/messenger", ".messenger-layout"],
  ]) {
    await page.goto(url);
    const content = page.locator(surface).first();
    const openWidth = await width(sidebar);
    const contentWidth = await width(content);
    await page.getByRole("button", { name: "Свернуть меню" }).click();
    await expect.poll(() => width(sidebar)).toBeLessThan(openWidth);
    await expect.poll(() => width(content)).toBeGreaterThan(contentWidth + 20);
    expect(await page.getByRole("main").evaluate((main) => {
      const { paddingLeft, paddingRight } = getComputedStyle(main);
      const available = main.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
      return Math.abs(main.querySelector(".page").getBoundingClientRect().width - available);
    })).toBeLessThan(1);
    await page.getByRole("button", { name: "Развернуть меню" }).click();
    await expect.poll(() => width(content)).toBeCloseTo(contentWidth, 0);
  }
});

test("компания и мессенджер вверху, воронки раскрываются внутри меню", async ({ page }) => {
  const fixture = crmFixture();
  const [sales, support] = fixture.data.departments;
  support.parent_id = sales.department_id;
  sales.head_user_id = "staff";
  fixture.data.users[1].departments = [sales];
  await fixture.setup(page);
  await page.goto("/company");
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  await expect(nav.locator(":scope > button, :scope > .nav-group > button")).toHaveText([
    "Компания", "Мессенджер", "Задачи", "Воронки сделок", "Сделки", "Клиенты", "Организации",
  ]);
  await expect(nav.locator(":scope > hr")).toHaveCount(1);
  const messenger = nav.getByRole("button", { name: "Мессенджер", exact: true });
  await messenger.click();
  await expect(page).toHaveURL(/\/messenger$/);
  await expect(messenger).toHaveAttribute("aria-current", "page");
  await expect(messenger).not.toHaveAttribute("aria-expanded", /.+/);
  const chatSections = /^(Личные диалоги|Групповые чаты|Чаты сделок|Чаты задач)$/;
  await expect(nav.getByRole("button", { name: chatSections, includeHidden: true })).toHaveCount(0);
  const messengerNav = page.getByRole("navigation", { name: "Разделы мессенджера" });
  await expect(messengerNav.getByRole("button", { name: chatSections })).toHaveCount(4);
  await nav.getByRole("button", { name: "Компания", exact: true }).click();

  const funnels = nav.getByRole("button", { name: "Воронки сделок", exact: true });
  await expect(nav.getByRole("button", { name: "Основная воронка" })).toBeHidden();
  await funnels.click();
  await expect(funnels).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("button", { name: "Основная воронка" })).toBeVisible();

  const salesNode = page.locator(".org-branch").filter({ has: page.getByRole("article", { name: "Продажи" }) });
  await expect(salesNode.getByRole("article", { name: "Поддержка" })).toBeVisible();
  const card = page.getByRole("article", { name: "Продажи" });
  await expect(card.getByText("Демо Менеджер", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Сотрудники · Продажи" }).click();
  const departmentDialog = page.getByRole("dialog", { name: "Сотрудники · Продажи" });
  await expect(departmentDialog).toBeVisible();
  await expect(departmentDialog.getByRole("region", { name: "Руководитель" }).getByText("staff@demo.example")).toHaveCount(1);
  await expect(departmentDialog.getByText("admin@demo.example")).toHaveCount(0);
  await expect(departmentDialog.getByRole("button", { name: "Написать", exact: true })).toHaveCount(0);
  await departmentDialog.getByText("Закрыть", { exact: true }).click();
  await expect(departmentDialog).toBeHidden();
});

test("схема компании перемещается за сетку, а карточки открываются по клику", async ({ page }) => {
  const fixture = crmFixture();
  await fixture.setup(page);
  await page.goto("/company");

  const canvas = page.getByRole("region", { name: "Дерево отделов" });
  const box = await canvas.boundingBox();
  const offset = () => canvas.evaluate((element) => ({ left: element.scrollLeft, top: element.scrollTop }));
  const initial = await offset();
  const start = { x: box.x + 80, y: box.y + 75 };

  await page.mouse.move(start.x, start.y);
  await expect(canvas).toHaveCSS("cursor", "grab");
  await page.mouse.down();
  await expect(canvas).toHaveCSS("cursor", "grabbing");
  await page.mouse.move(start.x - 45, start.y - 40);
  expect(await offset()).toEqual({ left: initial.left + 45, top: initial.top + 40 });
  await page.mouse.up();
  await expect(canvas).toHaveCSS("cursor", "grab");

  const card = canvas.getByRole("article", { name: "Компания", exact: true });
  const heading = card.getByRole("heading");
  await heading.hover();
  await expect(heading).toHaveCSS("cursor", "default");
  const cardBox = await heading.boundingBox();
  const afterPan = await offset();
  await page.mouse.down();
  await page.mouse.move(cardBox.x + 12, cardBox.y + 20);
  expect(await offset()).toEqual(afterPan);
  await page.mouse.up();
  await card.getByRole("button", { name: "Сотрудники · Компания", exact: true }).click();
  await expect(page).toHaveURL(/\/company$/);
  await expect(page.getByRole("dialog", { name: "Сотрудники · Компания" })).toBeVisible();
  await page.keyboard.press("Escape");

  await canvas.getByRole("button", { name: "Добавить в компанию", exact: true }).click();
  const typeDialog = page.getByRole("dialog", { name: "Добавить в структуру" });
  await typeDialog.getByRole("radio", { name: /Команда/ }).click();
  await typeDialog.getByRole("button", { name: "Продолжить" }).click();
  const wizard = page.getByRole("dialog", { name: "Создание команды" });
  await wizard.getByRole("textbox", { name: "Название" }).fill("Проектная группа");
  await wizard.getByRole("textbox", { name: "Описание" }).fill("Временный запуск");
  await wizard.getByRole("button", { name: "Продолжить" }).click();
  await wizard.getByRole("button", { name: "добавлены как совместители" }).click();
  await wizard.getByRole("option", { name: /Переведены из других отделов/ }).click();
  await wizard.getByRole("button", { name: "Создать команду" }).click();
  await expect(page.getByRole("article", { name: "Проектная группа" })).toBeVisible();
});

test("масштаб схемы меняется вместе с карточками и сбрасывается до 100%", async ({ page }) => {
  await crmFixture().setup(page);
  await page.goto("/company");
  const board = page.getByRole("region", { name: "Дерево отделов" });
  const root = board.getByRole("article", { name: "Компания", exact: true });
  const zoom = page.getByRole("group", { name: "Масштаб схемы" });
  const increase = zoom.getByRole("button", { name: "Увеличить масштаб" });
  const decrease = zoom.getByRole("button", { name: "Уменьшить масштаб" });
  const initial = await root.boundingBox();
  const viewport = await board.boundingBox();
  const centerY = viewport.y + viewport.height / 2;

  await increase.click();
  await expect(zoom.getByRole("button", { name: /Масштаб 110%/ })).toBeVisible();
  const enlarged = await root.boundingBox();
  expect(enlarged.width).toBeCloseTo(initial.width * 1.1, 0);
  expect(Math.abs(enlarged.y - (centerY + (initial.y - centerY) * 1.1))).toBeLessThan(3);

  await decrease.click();
  await decrease.click();
  expect((await root.boundingBox()).width).toBeCloseTo(initial.width * 0.9, 0);
  await zoom.getByRole("button", { name: /Сбросить до 100%/ }).click();
  expect((await root.boundingBox()).width).toBe(initial.width);

  for (let step = 0; step < 5; step += 1) await increase.click();
  await expect(zoom.getByRole("button", { name: /Масштаб 150%/ })).toBeVisible();
  await expect(increase).toBeDisabled();
});

test("чаты сделок и задач открываются в разделах мессенджера", async ({ page }) => {
  const fixture = crmFixture();
  fixture.data.messages["deal:deal-1"] = [{ message_id: "m-deal", body: "Согласуем поставку", author_name: "Ирина", created_at: new Date().toISOString() }];
  fixture.data.messages["task:task-1"] = [{ message_id: "m-task", body: "Смета готова", author_name: "Ирина", created_at: new Date().toISOString() }];
  await fixture.setup(page);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto("/messenger/deals");
  const rail = page.getByRole("navigation", { name: "Разделы мессенджера" });
  const list = page.getByRole("list", { name: "Диалоги" });
  await page.getByRole("searchbox", { name: "Поиск сделок для чата" }).fill("Оборудование");
  await list.getByRole("button", { name: /Оборудование для офиса/ }).click();
  await expect(page.getByText("Согласуем поставку", { exact: true })).toBeVisible();
  await expect(list).toBeHidden();
  await page.getByRole("button", { name: "К списку чатов" }).click();
  await expect(list).toBeVisible();
  await rail.getByRole("button", { name: "Чаты задач" }).click();
  await page.getByRole("searchbox", { name: "Поиск задач для чата" }).fill("Собрать смету");
  await list.getByRole("button", { name: /Собрать смету/ }).click();
  await expect(page.getByText("Смета готова", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Открыть задачу", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Собрать смету" }).getByRole("button", { name: "Карточка" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Смета готова", { exact: true })).toBeVisible();
  expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(390);
});
