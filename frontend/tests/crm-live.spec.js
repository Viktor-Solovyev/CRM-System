import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const email = process.env.CRM_LIVE_ADMIN_EMAIL;
const password = process.env.CRM_LIVE_ADMIN_PASSWORD;
test.use({ actionTimeout: 8_000 });

async function session(page) {
  const token = await page.evaluate(() => localStorage.getItem("crm_auth_token"));
  const headers = { Authorization: `Bearer ${token}` };
  return {
    get: async (path) => {
      const response = await page.request.get(path, { headers });
      expect(response.ok(), `GET ${path}: ${response.status()}`).toBe(true);
      return response.json();
    },
    send: (path, method, data) => page.request.fetch(path, { method, headers, data }),
  };
}

function observeFrames(page) {
  const sent = [];
  const received = [];
  for (const [event, log] of [["framesent", sent], ["framereceived", received]]) {
    page.on("websocket", (socket) => {
      socket.on(event, ({ payload }) => log.push(JSON.parse(payload.toString())));
    });
  }
  return { sent, received };
}

function waitForRoom(frames, room) {
  return expect.poll(() => frames.sent.some((frame) => frame.action === "subscribe" && frame.room === room)).toBe(true);
}

async function invite(admin, employee, { name, email, department, role, password }) {
  await admin.getByRole("button", { name: "Пригласить сотрудника", exact: true }).click();
  await admin.getByRole("button", { name: "Ссылка", exact: true }).click();
  await admin.getByRole("button", { name: "Выбрать отделы и роли", exact: true }).click();
  await admin.getByRole("checkbox", { name: role, exact: true }).check();
  await admin.getByRole("checkbox", { name: department, exact: true }).check();
  await admin.getByRole("button", { name: "Создать ссылку" }).click();
  const link = admin.getByRole("link", { name: /\/invite\// });
  await expect(link).toBeVisible();
  await employee.goto(await link.getAttribute("href"));
  await employee.getByRole("textbox", { name: "Рабочий Email" }).fill(email);
  await employee.getByLabel("ФИО", { exact: true }).fill(name);
  await employee.getByLabel(/Придумайте пароль/).fill(password);
  await employee.getByRole("button", { name: "Активировать аккаунт" }).click();
  await expect(employee).toHaveURL(/\/deals$/);
  await admin.reload();
  await admin.getByRole("button", { name: "Сотрудники", exact: true }).click();
  await expect(admin.getByRole("row").filter({ hasText: email })).toContainText(role);
}

async function createDeal(page, { title, owner, company, contact }) {
  await page.getByRole("button", { name: "+ Сделка", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Новая сделка" });
  await form.getByLabel("Название сделки", { exact: true }).fill(title);
  await form.getByLabel("Сумма", { exact: true }).fill("500000");
  await form.getByRole("combobox", { name: "Организация", exact: true }).selectOption({ label: company });
  await form.getByRole("combobox", { name: "Ответственный", exact: true }).selectOption({ label: owner });
  await form.getByRole("combobox", { name: "Основной клиент", exact: true }).selectOption({ label: contact });
  const [response] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/deals" && response.request().method() === "POST"),
    form.getByRole("button", { name: "Создать сделку", exact: true }).click(),
  ]);
  expect(response.status()).toBe(201);
  await expect(form).toHaveCount(0);
  return (await response.json()).deal_id;
}

test("сценарий защиты на реальном API с Kafka и WebSocket", async ({ page: admin, browser, baseURL }) => {
  test.skip(!email || !password || !process.env.CRM_E2E_URL, "Укажите адрес стенда и данные тестового администратора.");
  expect(["127.0.0.1", "localhost", "[::1]"]).toContain(new URL(baseURL).hostname);
  test.setTimeout(120_000);
  const tag = randomUUID().slice(0, 8);
  const department = `Продажи ${tag}`;
  const role = `Диплом ${tag}`;
  const company = `Маяк ${tag}`;
  const contactEmail = `contact-${tag}@example.test`;
  const pipeline = `Воронка ${tag}`;
  const board = `Доска ${tag}`;
  const title = `Поставка ${tag}`;
  const openDealTitle = `Внедрение ${tag}`;
  const taskTitle = `Согласовать поставку ${tag}`;
  const directTask = `Проверить договор ${tag}`;
  const employee = `Алексей ${tag}`;
  const colleague = `Елена ${tag}`;
  const employeeEmail = `alex-${tag}@example.test`;
  const colleagueEmail = `elena-${tag}@example.test`;
  const invitePassword = randomUUID();
  const firstContext = await browser.newContext({ baseURL });
  const secondContext = await browser.newContext({ baseURL });
  try {
    const first = await firstContext.newPage();
    const second = await secondContext.newPage();
    const secondFrames = observeFrames(second);

    const { adminSession, adminUser, firstUser, secondUser } = await test.step("Приглашения, отдел и общая роль", async () => {
      await admin.goto("/company");
      await admin.getByLabel("Логин или email").fill(email);
      await admin.getByLabel("Пароль", { exact: true }).fill(password);
      await admin.getByRole("button", { name: "Войти", exact: true }).click();
      await expect(admin.getByRole("heading", { name: "Компания", exact: true, level: 1 })).toBeVisible();
      const adminSession = await session(admin);
      const { user: adminUser } = await adminSession.get("/api/auth/me");

      await admin.getByRole("button", { name: "+ Отдел", exact: true }).click();
      const dialog = admin.getByRole("dialog");
      await dialog.getByLabel("Название отдела").fill(department);
      await dialog.getByRole("button", { name: "Добавить отдел", exact: true }).click();
      await admin.getByRole("button", { name: `Редактировать отдел ${department}` }).click();
      await dialog.getByRole("combobox", { name: "Руководитель" }).selectOption(adminUser.user_id);
      await dialog.getByRole("button", { name: "Сохранить" }).click();
      await expect(admin.getByRole("article", { name: department }).getByText(adminUser.full_name, { exact: true })).toBeVisible();

      const subDepartment = `Команда ${tag}`;
      await admin.getByRole("button", { name: "+ Отдел", exact: true }).click();
      await dialog.getByLabel("Название отдела").fill(subDepartment);
      await dialog.getByRole("combobox", { name: "Родительский отдел" }).selectOption({ label: department });
      await dialog.getByRole("button", { name: "Добавить отдел", exact: true }).click();
      const branch = admin.locator(".org-branch").filter({ has: admin.getByRole("article", { name: department, exact: true }) });
      await expect(branch.getByRole("article", { name: subDepartment, exact: true })).toBeVisible();

      await admin.getByRole("button", { name: "Роли", exact: true }).click();
      await admin.getByRole("button", { name: "+ Авторская роль" }).click();
      await dialog.getByLabel("Название роли").fill(role);
      for (const permission of ["Создание и редактирование своих сделок", "Создание задач"]) {
        await dialog.getByRole("checkbox", { name: permission, exact: true }).check();
      }
      await dialog.getByRole("button", { name: "Создать роль" }).click();
      await admin.getByRole("button", { name: `Редактировать роль ${role}` }).click();
      await dialog.getByLabel("Описание роли").fill("Продажи и общие задачи");
      await dialog.getByRole("button", { name: "Сохранить" }).click();
      await expect(dialog).toHaveCount(0);

      await invite(admin, first, { name: employee, email: employeeEmail, department, role, password: invitePassword });
      await invite(admin, second, { name: colleague, email: colleagueEmail, department, role, password: invitePassword });
      const { items } = await adminSession.get("/api/users");
      return {
        adminSession, adminUser,
        firstUser: items.find((user) => user.email === employeeEmail),
        secondUser: items.find((user) => user.email === colleagueEmail),
      };
    });
    const [firstSession, secondSession] = await Promise.all([session(first), session(second)]);

    await test.step("Организация и контакт с предупреждением о дубле", async () => {
      await admin.goto("/companies");
      await admin.getByRole("button", { name: "+ Новая организация" }).click();
      const form = admin.getByRole("dialog");
      await form.getByLabel("Название организации").fill(company);
      await form.getByRole("button", { name: "Создать", exact: true }).click();
      await expect(admin.getByRole("button", { name: company, exact: true })).toBeVisible();

      await admin.goto("/contacts");
      await admin.getByRole("button", { name: "+ Новый клиент" }).click();
      await form.getByLabel("Имя", { exact: true }).fill(`Ирина ${tag}`);
      await form.getByLabel("Email", { exact: true }).fill(contactEmail);
      await form.getByRole("combobox", { name: "Организация", exact: true }).selectOption({ label: company });
      await form.getByRole("button", { name: "Создать", exact: true }).click();
      await expect(admin.getByRole("button", { name: `Ирина ${tag}`, exact: true })).toBeVisible();

      await admin.getByRole("button", { name: "+ Новый клиент" }).click();
      await form.getByLabel("Имя", { exact: true }).fill(`Анна ${tag}`);
      await form.getByLabel("Email", { exact: true }).fill(contactEmail);
      await form.getByRole("button", { name: "Создать", exact: true }).click();
      await expect(form.getByRole("button", { name: `Ирина ${tag}`, exact: true })).toBeVisible();
      await expect(form.getByRole("button", { name: "Сохранить всё равно" })).toBeVisible();
      await form.getByRole("button", { name: "Отмена" }).click();
    });

    const { pipelineId, boardId } = await test.step("Настройка стадий и состава доски", async () => {
      await admin.goto("/deals");
      await admin.getByRole("button", { name: "+ Воронка" }).click();
      const form = admin.getByRole("dialog", { name: "Новая воронка" });
      await form.getByLabel("Название воронки").fill(pipeline);
      await form.getByLabel("Промежуточная стадия 1").fill("Квалификация");
      await form.getByRole("button", { name: "+ Стадия" }).click();
      await form.getByLabel("Промежуточная стадия 2").fill("Обсуждение");
      await form.getByRole("button", { name: "Создать", exact: true }).click();
      await expect(admin.getByRole("heading", { name: pipeline, exact: true })).toBeVisible();
      const pipelineId = new URL(admin.url()).searchParams.get("pipeline");
      await admin.getByRole("button", { name: "Стадии", exact: true }).click();
      const settings = admin.getByRole("dialog", { name: `Стадии · ${pipeline}` });
      await settings.getByRole("button", { name: "Редактировать стадию Обсуждение" }).click();
      const editor = admin.getByRole("dialog", { name: /Редактирование стадии/ });
      await editor.getByLabel("Название стадии").fill("Переговоры");
      await editor.getByLabel("Цвет").fill("#2cb98a");
      await editor.getByRole("button", { name: "Сохранить", exact: true }).click();
      await settings.getByRole("button", { name: "Поднять стадию Переговоры" }).click();
      await settings.getByRole("button", { name: "Сохранить порядок" }).click();
      await expect(settings.getByRole("listitem").nth(1)).toContainText("Переговоры");
      await expect.poll(async () => {
        const { items } = await adminSession.get("/api/pipelines");
        return items.find((entry) => entry.pipeline_id === pipelineId).stages[1].name;
      }).toBe("Переговоры");

      await admin.goto("/tasks/boards/new");
      await admin.getByLabel("Название доски").fill(board);
      await admin.getByRole("combobox", { name: "Масштаб доски", exact: true }).selectOption("department");
      await admin.getByRole("combobox", { name: "Отдел", exact: true }).selectOption({ label: department });
      await admin.getByRole("checkbox", { name: employee, exact: true }).check();
      await admin.getByRole("button", { name: "Создать", exact: true }).click();
      await expect(admin).toHaveURL(/\/tasks\/boards\/[^/]+$/);
      const boardId = new URL(admin.url()).pathname.split("/").at(-1);
      await admin.getByRole("button", { name: "Участники и приглашения", exact: true }).click();
      const members = admin.getByRole("dialog", { name: `Участники · ${board}` });
      await members.getByRole("combobox", { name: "Сотрудник", exact: true }).selectOption({ label: colleague });
      await members.getByRole("button", { name: "Отправить приглашение", exact: true }).click();
      await expect(members.getByText("Ожидает ответа")).toBeVisible();
      await members.getByRole("button", { name: "Закрыть", exact: true }).click();
      await second.goto("/tasks/boards");
      await second.getByRole("button", { name: "Принять", exact: true }).first().click();
      await expect(second).toHaveURL(new RegExp(`/tasks/boards/${boardId}$`));
      const { items } = await adminSession.get("/api/boards");
      expect(items.find((entry) => entry.board_id === boardId).member_ids).toEqual(
        expect.arrayContaining([firstUser.user_id, secondUser.user_id]),
      );
      return { pipelineId, boardId };
    });

    const boardPath = `/deals?pipeline=${pipelineId}`;
    const { dealId, deal } = await test.step("Перенос сделки через WebSocket и одна запись в истории", async () => {
      await admin.goto(boardPath);
      const dealId = await createDeal(admin, { title, owner: employee, company, contact: `Ирина ${tag}` });
      await second.goto(boardPath);
      await waitForRoom(secondFrames, `pipeline:${pipelineId}`);
      await second.getByRole("button", { name: title }).click();
      const foreign = second.getByRole("dialog", { name: title });
      await expect(foreign.getByRole("button", { name: "Редактировать сделку" })).toHaveCount(0);
      await expect(foreign.getByRole("button", { name: "Перенести" })).toHaveCount(0);
      await foreign.getByRole("button", { name: "Закрыть" }).click();
      await first.goto(`/deals/${dealId}`);
      const deal = first.getByRole("dialog", { name: title });
      const edit = deal.getByRole("button", { name: "Редактировать сделку" });
      const savedContact = (await firstSession.get(`/api/deals/${dealId}`)).contacts.find((item) => item.is_primary);
      await edit.click();
      await expect(deal.getByLabel("Ответственный", { exact: true })).toHaveJSProperty("readOnly", true);
      const primary = deal.getByRole("combobox", { name: "Основной клиент", exact: true });
      await primary.selectOption("");
      await deal.getByRole("button", { name: "Сохранить", exact: true }).click();
      await expect.poll(async () => (await firstSession.get(`/api/deals/${dealId}`)).contacts).toContainEqual(
        expect.objectContaining({ contact_id: savedContact.contact_id, is_primary: false }),
      );
      await edit.click();
      await primary.selectOption(savedContact.contact_id);
      await deal.getByRole("button", { name: "Сохранить", exact: true }).click();
      await expect(deal.getByText(`Ирина ${tag}`, { exact: true })).toBeVisible();
      await deal.getByRole("combobox", { name: "Новая стадия" }).selectOption({ label: "Переговоры" });
      await deal.getByRole("button", { name: "Перенести" }).click();
      await expect.poll(() => secondFrames.received.some((frame) => frame.type === "deal_event"
        && frame.event?.entity_id === dealId && frame.event?.event_type === "deal_stage_changed")).toBe(true);
      const column = second.locator(".kanban-col").filter({ has: second.getByText("Переговоры", { exact: true }) });
      await expect(column.getByRole("button", { name: title })).toBeVisible();
      await deal.getByRole("button", { name: "История" }).click();
      await expect(deal.getByText(/→ Переговоры$/)).toHaveCount(1);
      return { dealId, deal };
    });

    await test.step("Одновременное взятие задачи и живое упоминание в чате", async () => {
      await deal.getByRole("button", { name: "Задачи", exact: true }).click();
      await deal.getByRole("button", { name: "+ Задача по сделке" }).click();
      await deal.getByLabel("Название задачи").fill(taskTitle);
      await deal.getByRole("combobox", { name: "Роль исполнителя", exact: true }).selectOption({ label: role });
      await deal.getByRole("combobox", { name: "Доска задач", exact: true }).selectOption({ label: board });
      await deal.getByRole("button", { name: "Создать задачу", exact: true }).click();
      await expect(deal.getByRole("button", { name: taskTitle, exact: true })).toBeVisible();
      const { items } = await adminSession.get(`/api/tasks?deal_id=${dealId}`);
      const task = items.find((item) => item.title === taskTitle);
      const claimPath = `/api/tasks/${task.task_id}/claim`;
      const claims = await Promise.all([firstSession.send(claimPath, "POST"), secondSession.send(claimPath, "POST")]);
      expect(claims.map((response) => response.status()).sort()).toEqual([200, 409]);
      const winner = claims[0].status() === 200 ? firstUser : secondUser;
      const persisted = await adminSession.get(`/api/tasks/${task.task_id}`);
      expect(persisted).toMatchObject({ taken_by_user_id: winner.user_id, status: "in_progress" });

      await second.goto(`/tasks/boards/${boardId}`);
      await expect(second.getByRole("button", { name: "Настройки доски", exact: true })).toHaveCount(0);
      await second.getByRole("button", { name: taskTitle }).click();
      const secondTask = second.getByRole("dialog", { name: taskTitle });
      await expect(secondTask.getByRole("link", { name: title, exact: true })).toBeVisible();
      await secondTask.getByRole("button", { name: "Чат задачи" }).click();
      await waitForRoom(secondFrames, `task:${task.task_id}`);
      await deal.getByRole("button", { name: taskTitle, exact: true }).click();
      const taskCard = first.getByRole("dialog", { name: taskTitle });
      await taskCard.getByRole("button", { name: "Чат задачи" }).click();
      const input = taskCard.getByRole("textbox", { name: "Сообщение в чат задачи" });
      await input.fill(`@${colleague}`);
      await taskCard.getByRole("button", { name: colleague, exact: true }).click();
      const body = `@${colleague} проверь договор`;
      await input.fill(body);
      await taskCard.getByRole("button", { name: "Отправить", exact: true }).click();
      await expect.poll(() => secondFrames.received.some((frame) => frame.type === "chat_message"
        && frame.entity_id === task.task_id && frame.message?.body === body)).toBe(true);
      await expect(secondTask.getByText(body, { exact: true })).toHaveCount(1);
      await second.goto("/tasks/my");
      await second.getByRole("button", { name: /Уведомления · непрочитанных/ }).click();
      await second.getByRole("button", { name: new RegExp(`${employee} упомянул вас в чате`) }).click();
      await expect(second).toHaveURL(new RegExp(`[?&]task=${task.task_id}(&|$)`));
      await expect(secondTask.getByText(body, { exact: true })).toHaveCount(1);
      await second.reload();
      await expect(secondTask.getByText(body, { exact: true })).toHaveCount(1);
      await expect(second.getByRole("button", { name: "Уведомления", exact: true })).toBeVisible();
    });

    await test.step("Личный диалог, непрочитанные и приватный групповой чат", async () => {
      await first.goto("/messenger/direct");
      await first.getByRole("button", { name: "Новый диалог", exact: true }).click();
      const directDialog = first.getByRole("dialog", { name: "Новый диалог" });
      await directDialog.getByRole("combobox", { name: "Собеседник" }).selectOption(secondUser.user_id);
      const roomPath = "/api/chats/messenger";
      const fromPage = first.waitForResponse((response) => new URL(response.url()).pathname === roomPath
        && response.request().method() === "POST");
      const [opened, mirrored] = await Promise.all([
        fromPage,
        secondSession.send(roomPath, "POST", { kind: "direct", member_ids: [firstUser.user_id] }),
        directDialog.getByRole("button", { name: "Открыть диалог" }).click(),
      ]);
      expect(opened.status()).toBe(201);
      expect(mirrored.status()).toBe(201);
      const { chat_id: chatId } = await opened.json();
      expect((await mirrored.json()).chat_id).toBe(chatId);
      expect((await adminSession.send(`/api/chats/room/${chatId}/messages`, "GET")).status()).toBe(404);
      const deniedFrame = await admin.evaluate((room) => new Promise((resolve) => {
        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const token = localStorage.getItem("crm_auth_token");
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
        const timer = setTimeout(() => { ws.close(); resolve(null); }, 5000);
        ws.onopen = () => ws.send(JSON.stringify({ action: "subscribe", room }));
        ws.onmessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.room !== room || message.type !== "error") return;
          clearTimeout(timer);
          ws.close();
          resolve(message.type);
        };
      }), `room:${chatId}`);
      expect(deniedFrame).toBe("error");

      await second.goto("/messenger/direct");
      const personalMessage = "Проверь результаты демонстрации";
      const senderChat = first.getByRole("region", { name: "Переписка" });
      await senderChat.getByRole("textbox", { name: "Сообщение в чат", exact: true }).fill(personalMessage);
      await senderChat.getByRole("button", { name: "Отправить", exact: true }).click();
      const list = second.getByRole("list", { name: "Диалоги" });
      await second.getByRole("button", { name: "Непрочитанные", exact: true }).click();
      const unread = list.getByRole("button", { name: new RegExp(employee) });
      await expect(unread).toContainText(personalMessage);
      await unread.click();
      const recipientChat = second.getByRole("region", { name: "Переписка" });
      await expect(recipientChat.getByText(personalMessage, { exact: true })).toHaveCount(1);
      await expect(unread).toHaveCount(0);
      await waitForRoom(secondFrames, `room:${chatId}`);

      const followUp = "Изменения уже на стенде";
      await senderChat.getByRole("textbox", { name: "Сообщение в чат", exact: true }).fill(followUp);
      await senderChat.getByRole("button", { name: "Отправить", exact: true }).click();
      await expect.poll(() => secondFrames.received.some((frame) => frame.type === "chat_updated" && frame.entity_id === chatId)).toBe(true);
      await expect(recipientChat.getByText(followUp, { exact: true })).toHaveCount(1);
      await second.reload();
      await expect(recipientChat.getByText(followUp, { exact: true })).toHaveCount(1);
      const historyPath = `/api/chats/room/${chatId}/messages?limit=1`;
      const lastPage = await secondSession.get(historyPath);
      expect(lastPage).toMatchObject({ has_more: true, items: [{ body: followUp }] });
      const earlier = await secondSession.get(`${historyPath}&before=${lastPage.items[0].message_id}`);
      expect(earlier).toMatchObject({ has_more: false, items: [{ body: personalMessage }] });

      const group = `К защите ${tag}`;
      await first.getByRole("navigation", { name: "Разделы мессенджера" }).getByRole("button", { name: "Групповые чаты" }).click();
      await first.getByRole("button", { name: "Новая группа", exact: true }).click();
      const groupDialog = first.getByRole("dialog", { name: "Новая группа" });
      await groupDialog.getByLabel("Название группы").fill(group);
      await groupDialog.getByRole("checkbox", { name: colleague, exact: true }).check();
      await groupDialog.getByRole("checkbox", { name: adminUser.full_name, exact: true }).check();
      await groupDialog.getByRole("button", { name: "Создать группу" }).click();
      await expect(senderChat.getByRole("heading", { name: group, exact: true })).toBeVisible();
      await senderChat.getByRole("textbox", { name: "Сообщение в чат", exact: true }).fill("Материалы к защите готовы");
      await senderChat.getByRole("button", { name: "Отправить", exact: true }).click();
      await admin.goto("/messenger/group");
      await admin.getByRole("list", { name: "Диалоги" }).getByRole("button", { name: new RegExp(group) }).click();
      const groupChat = admin.getByRole("region", { name: "Переписка" });
      await expect(groupChat.getByText("Материалы к защите готовы", { exact: true })).toBeVisible();
      await groupChat.getByRole("button", { name: "Участники · 3", exact: true }).click();
      await expect(admin.getByRole("dialog").getByText(colleague, { exact: true })).toBeVisible();
    });

    await test.step("Закрытие сделки и передача открытой работы руководителю", async () => {
      await first.goto(`/deals/${dealId}`);
      await deal.getByRole("combobox", { name: "Новая стадия" }).selectOption({ label: "Успешно" });
      await deal.getByRole("button", { name: "Перенести" }).click();
      await expect(deal.getByText("Успешно", { exact: true })).toBeVisible();
      await admin.goto(boardPath);
      const openDealId = await createDeal(admin, { title: openDealTitle, owner: employee, company, contact: `Ирина ${tag}` });
      await admin.goto("/tasks/new");
      await admin.getByLabel("Название задачи").fill(directTask);
      await admin.getByRole("combobox", { name: "Исполнитель", exact: true }).selectOption({ label: employee });
      const [response] = await Promise.all([
        admin.waitForResponse((response) => new URL(response.url()).pathname === "/api/tasks" && response.request().method() === "POST"),
        admin.getByRole("main").getByRole("button", { name: "Создать задачу", exact: true }).click(),
      ]);
      expect(response.status()).toBe(201);
      const { task_id: taskId } = await response.json();

      await admin.goto("/company?tab=employees");
      const row = admin.getByRole("row").filter({ hasText: employeeEmail });
      await row.getByRole("button", { name: "Удалить", exact: true }).click();
      const confirmation = admin.getByRole("dialog", { name: "Удаление сотрудника" });
      await confirmation.getByRole("button", { name: "Удалить", exact: true }).click();
      await expect(row).toHaveCount(0);
      await expect(admin.getByRole("status").filter({ hasText: "Преемник" })).toContainText(adminUser.full_name);
      await expect.poll(async () => (await adminSession.get(`/api/deals/${openDealId}`)).owner_id).toBe(adminUser.user_id);
      await expect.poll(async () => (await adminSession.get(`/api/tasks/${taskId}`)).assignee_user_id).toBe(adminUser.user_id);
      const closed = await adminSession.get(`/api/deals/${dealId}`);
      expect(closed).toMatchObject({ owner_id: firstUser.user_id, stage_kind: "won", closed_at: expect.any(String) });
      await admin.reload();
      await expect(row).toHaveCount(0);
      await admin.getByRole("button", { name: "Архив удалённых", exact: true }).click();
      await expect(admin.getByRole("row").filter({ hasText: employeeEmail }).getByRole("button", { name: "Восстановить" })).toBeVisible();
      await first.reload();
      await expect(first.getByRole("heading", { name: "Вход в CRM" })).toBeVisible();
    });
  } finally {
    await Promise.all([firstContext.close(), secondContext.close()]);
  }
});
