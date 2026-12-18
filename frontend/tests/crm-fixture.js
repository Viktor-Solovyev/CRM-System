export function crmFixture() {
  const defaultColumns = [
    { column_id: "open", name: "К выполнению", status_code: "open" },
    { column_id: "progress", name: "В работе", status_code: "in_progress" },
    { column_id: "done", name: "Готово", status_code: "done" },
  ];
  const permission = { "deals.view": true, "deals.edit": true, "contacts.view": true, "contacts.edit": true, "tasks.view": true, "tasks.create": true };
  const basicPermissions = { "tasks.work_own": true, "boards.view": true, "pipelines.view": true, "deals.work_own": true, "contacts.view": true };
  const admin = { user_id: "admin", full_name: "Демо Администратор", email: "admin@demo.example", is_active: true, permissions: { "*": true }, role_ids: ["manager"], roles: [{ role_id: "manager", name: "Менеджер" }], departments: [{ department_id: "sales", name: "Продажи" }] };
  const staff = { user_id: "staff", full_name: "Демо Менеджер", email: "staff@demo.example", is_active: true, permissions: permission, role_ids: ["manager"], roles: [{ role_id: "manager", name: "Менеджер" }], departments: [{ department_id: "sales", name: "Продажи" }] };
  const requiredWorkFields = new Set(["position", "roles", "departments"]);
  const data = {
    users: [admin, staff],
    roles: [
      { role_id: "manager", name: "Менеджер", is_system: true, permissions: permission },
      { role_id: "lawyer", name: "Юрист", is_system: false, permissions: { "tasks.view": true } },
      { role_id: "basic", name: "Базовый доступ", is_system: true, permissions: basicPermissions },
    ],
    departments: [{ department_id: "sales", name: "Продажи" }, { department_id: "support", name: "Поддержка" }],
    company: { director_user_id: "admin" },
    pipelines: [{
      pipeline_id: "sales-pipe",
      name: "Основная воронка",
      stages: [
        { stage_id: "new", name: "Новая", stage_kind: "initial" },
        { stage_id: "won", name: "Успех", stage_kind: "won" },
        { stage_id: "lost", name: "Отказ", stage_kind: "lost" },
      ],
    }],
    deals: [{
      deal_id: "deal-1", title: "Оборудование для офиса", subject: "Мебель", amount: "1000", currency: "RUB",
      pipeline_id: "sales-pipe", pipeline_name: "Основная воронка", stage_id: "new", stage_name: "Новая",
      stage_kind: "initial", owner_id: "admin", company_id: "company-1", contacts: [{ contact_id: "contact-1", is_primary: true }],
      sort_order: 1000, deadline_at: "2030-01-15T16:59:59.999Z", contract_url: "https://example.com/contract",
    }],
    companies: [{ company_id: "company-1", name: "Маяк", inn: "100", bank_account: "012345", signatory_basis: "Устав" }],
    contacts: [{
      contact_id: "contact-1", first_name: "Ирина", last_name: "Лебедева", middle_name: "Петровна", phone: "+70001112233",
      email: "contact@demo.example", company_id: "company-1", company_name: "Маяк", extra_phone: "+70001110000", pdn_consent: true,
    }],
    boards: [{
      board_id: "board-1", name: "Продажи · задачи", scope_type: "team", visibility: "public", accent_color: "#2563eb",
      creator_id: "admin", member_ids: ["admin", "staff"],
      members: [{ user_id: "admin", board_role: "owner" }, { user_id: "staff", board_role: "member" }],
      columns: defaultColumns,
    }],
    boardInvites: [],
    tasks: [
      { task_id: "task-1", title: "Собрать смету", board_id: "board-1", column_id: "open", status: "open", priority: "Средний",
        assignee_user_id: "admin", assignee_ids: ["admin"], creator_id: "admin", deadline_at: "2001-01-01T00:00:00Z", deal_id: "deal-1" },
      { task_id: "task-role", title: "Задача менеджера", status: "open", assignee_role_id: "manager", creator_id: "staff", priority: "Средний", assignee_ids: [] },
    ],
    messages: {},
    notifications: [],
    activities: [],
    invites: new Map(),
    requests: [],
    overrides: [],
  };
  let number = 20;
  const sockets = new Set();
  const match = (path, pattern) => path.match(pattern);
  const response = (json, status = 200) => ({ json, status });
  const none = (status = 404, detail = "Запись не найдена") => response({ detail }, status);
  function collection(items, params) {
    const offset = Number(params.get("offset") || 0);
    const limit = Number(params.get("limit") || 100);
    return response({ items: items.slice(offset, offset + limit) });
  }
  function send(room, event, userId) {
    for (const connection of sockets) {
      if (userId ? connection.userId === userId : connection.rooms.has(room)) connection.ws.send(JSON.stringify(event));
    }
  }
  function assignments(user, body) {
    user.role_ids = [...body.role_ids];
    user.department_ids = [...body.department_ids];
    user.direct_role_ids = [...body.role_ids];
    user.direct_department_ids = [...body.department_ids];
    user.roles = data.roles.filter((role) => user.role_ids.includes(role.role_id));
    user.departments = data.departments.filter((department) => user.department_ids.includes(department.department_id));
    return user;
  }

  async function handle(method, url, body, user) {
    const { pathname: path, searchParams: q } = url;
    data.requests.push({ method, path, query: url.search, body });
    for (const override of data.overrides) {
      const result = await override(method, url, body, user);
      if (result) return result;
    }
    if (path === "/api/auth/login") return response({ user, access_token: user.user_id });
    if (path === "/api/auth/me") return response({ user });
    if (path === "/api/auth/logout") return response({ status: "ok" });
    if (path === "/api/chats/messenger" && method === "GET") return response({ items: [] });
    if (path === "/api/users" && method === "POST") {
      const user = assignments({
        user_id: `registered-${data.users.length}`, email: body.email, full_name: body.full_name, is_active: true, permissions: permission,
      }, body);
      data.users.push(user);
      return response(user, 201);
    }
    if (path === "/api/users") return collection(data.users.filter((record) => !record.deleted_at), q);
    if (path === "/api/users/deleted") return response({
      items: data.users.filter((record) => record.deleted_at && Date.parse(record.expires_at) > Date.now()),
    });
    const restore = match(path, /^\/api\/users\/([^/]+)\/restore$/);
    if (method === "POST" && restore) {
      const record = data.users.find(({ user_id }) => user_id === restore[1]);
      if (!record?.deleted_at || Date.parse(record.expires_at) <= Date.now()) return none();
      record.is_active = true;
      delete record.deleted_at;
      delete record.expires_at;
      assignments(record, { role_ids: [], department_ids: [] });
      record.permissions = {};
      if (data.company.director_user_id === record.user_id) data.company.director_user_id = null;
      for (const department of data.departments) {
        if (department.head_user_id === record.user_id) department.head_user_id = null;
      }
      return response({ status: "restored", user_id: record.user_id, is_active: record.is_active });
    }
    if (path === "/api/users/profile") {
      if (method === "PATCH") {
        const { profile_data, ...profile } = body;
        Object.assign(user, profile);
        if (profile_data) user.profile_data = { ...user.profile_data, ...profile_data };
      }
      return response({ ...user, profile_fields: (user.profile_fields ?? []).filter((field) => !requiredWorkFields.has(field)) });
    }
    const employee = match(path, /^\/api\/users\/([^/]+)$/);
    if (method === "DELETE" && employee) {
      const record = data.users.find(({ user_id }) => user_id === employee[1]);
      if (!record || record.deleted_at) return none();
      const deletedAt = Date.now();
      Object.assign(record, {
        is_active: false, deleted_at: new Date(deletedAt).toISOString(),
        expires_at: new Date(deletedAt + 7 * 86400000).toISOString(),
      });
      return response({ status: "deleted", user_id: record.user_id, delivery_status: "skipped" });
    }
    if (method === "GET" && employee) {
      const record = data.users.find(({ user_id }) => user_id === employee[1]);
      if (!record) return none();
      const privateFields = ["document_name", "employee_number", "contract_number", "document_note"];
      const fields = (record.profile_fields ?? []).filter((field) => !requiredWorkFields.has(field) && !privateFields.includes(field));
      const card = Object.fromEntries(["user_id", "full_name", "email", "avatar", "is_active",
        ...requiredWorkFields, ...["work_phone", "about"].filter((field) => fields.includes(field))]
        .map((field) => [field, record[field]]));
      const profile_data = Object.fromEntries(Object.entries(record.profile_data || {}).filter(([key]) => fields.includes(key)));
      return response({ ...card, profile_fields: fields, profile_data,
        ...(record.share_birth_date && fields.includes("birth_date") ? { birth_date: record.birth_date } : {}) });
    }
    if (path === "/api/org/roles") {
      if (method === "GET") return collection(data.roles, q);
      const created = {
        role_id: `role-${++number}`,
        name: body.name,
        description: body.description || "",
        is_system: false,
        permissions: body.permissions || {},
        user_ids: [],
        department_ids: [],
      };
      data.roles.push(created);
      return response(created, 201);
    }
    const roleAssign = match(path, /^\/api\/org\/roles\/([^/]+)\/assignments$/);
    if (roleAssign) {
      const found = data.roles.find((item) => item.role_id === roleAssign[1]);
      if (!found) return none();
      found.user_ids = [...(body.user_ids || [])];
      found.department_ids = [...(body.department_ids || [])];
      return response({ role_id: found.role_id, user_ids: found.user_ids, department_ids: found.department_ids });
    }
    const roleItem = match(path, /^\/api\/org\/roles\/([^/]+)$/);
    if (roleItem) {
      const idx = data.roles.findIndex((item) => item.role_id === roleItem[1]);
      if (idx === -1) return none();
      if (method === "DELETE") {
        data.roles.splice(idx, 1);
        return response({ status: "deleted" });
      }
      return response(Object.assign(data.roles[idx], body));
    }
    if (path === "/api/org/scope") {
      const ownDepts = user.department_ids || (user.departments || []).map((d) => d.department_id);
      return response({
        user,
        own_department_ids: ownDepts,
        subdepartment_ids: [],
        own_department_user_ids: [user.user_id],
        subdepartment_user_ids: [],
      });
    }
    if (path === "/api/org/company") {
      if (method === "PATCH") data.company = { director_user_id: body.director_user_id || null };
      return response(data.company);
    }
    if (path === "/api/org/departments") {
      if (method === "GET") return collection(data.departments, q);
      const created = {
        department_id: `dept-${++number}`,
        name: body.name,
        description: body.description || "",
        unit_type: body.unit_type || "department",
        parent_id: body.parent_id || null,
        head_user_id: body.head_user_id || null,
      };
      data.departments.push(created);
      const assigned = new Set([...(body.member_ids || []), ...(body.head_user_id ? [body.head_user_id] : [])]);
      for (const item of data.users) {
        if (!assigned.has(item.user_id)) continue;
        const nextDepts = body.transfer_mode === "move"
          ? [created.department_id]
          : [...new Set([...(item.department_ids || []), created.department_id])];
        assignments(item, { role_ids: item.role_ids || [], department_ids: nextDepts });
      }
      return response(created, 201);
    }
    if (path === "/api/auth/invites" && method === "POST") {
      const id = `invite-${data.invites.size + 1}`;
      data.invites.set(id, { ...body, email: body.email || null, role_ids: body.basic_access ? ["basic"] : body.role_ids || [],
        department_ids: body.department_ids || [] });
      return response({ invite_path: `/invite/${id}`, delivery_status: body.channel === "link" ? "link" : "sent" }, 201);
    }
    const invite = match(path, /^\/api\/auth\/invites\/([^/]+)(?:\/(accept))?$/);
    if (invite) {
      const inviteData = data.invites.get(invite[1]);
      if (!inviteData) return none();
      if (!invite[2]) return response(inviteData);
      const newUser = assignments({
        user_id: "invited", email: inviteData.email || body.email, full_name: body.full_name, is_active: true,
        permissions: inviteData.basic_access ? basicPermissions : permission,
      }, inviteData);
      data.users.push(newUser);
      return response({ access_token: newUser.user_id, user: newUser }, 201);
    }
    const assignment = match(path, /^\/api\/org\/users\/([^/]+)\/assignments$/);
    if (assignment) {
      if (!user.permissions?.["*"] && !user.permissions?.["org.manage"]) return none(403, "Недостаточно прав");
      const employee = data.users.find((item) => item.user_id === assignment[1]);
      if (!employee?.is_active) return none();
      if (method === "GET") return response({
        role_ids: employee.direct_role_ids ?? employee.role_ids ?? [],
        department_ids: employee.direct_department_ids ?? employee.department_ids ?? [],
      });
      return response(assignments(employee, body));
    }
    const department = match(path, /^\/api\/org\/departments\/([^/]+)$/);
    if (department) {
      const idx = data.departments.findIndex((item) => item.department_id === department[1]);
      if (idx === -1) return none();
      if (method === "DELETE") {
        data.departments.splice(idx, 1);
        for (const item of data.departments) {
          if (item.parent_id === department[1]) item.parent_id = null;
        }
        return response({ status: "deleted" });
      }
      return response(Object.assign(data.departments[idx], body));
    }

    if (path === "/api/pipelines") {
      if (method === "GET") return collection(data.pipelines, q);
      const middle = body.middle_stages.map((item) => ({
        ...item, stage_id: `stage-${++number}`, stage_kind: "normal", is_deletable: true,
      }));
      const stages = data.pipelines[0].stages.filter((stage) => stage.stage_kind !== "normal").map((stage) => ({
        ...stage, stage_id: `stage-${++number}`,
      }));
      stages.splice(1, 0, ...middle);
      const pipeline = { pipeline_id: `pipe-${++number}`, name: body.name, stages };
      data.pipelines.push(pipeline);
      return response(pipeline, 201);
    }
    const stages = match(path, /^\/api\/pipelines\/([^/]+)\/stages(?:\/([^/]+))?$/);
    if (stages) {
      const pipeline = data.pipelines.find((item) => item.pipeline_id === stages[1]);
      if (method === "POST") {
        const stage = { ...body, stage_id: `stage-${++number}`, stage_kind: "normal", is_deletable: true };
        const firstTerminal = pipeline.stages.findIndex((item) => ["won", "lost"].includes(item.stage_kind));
        pipeline.stages.splice(firstTerminal, 0, stage);
        return response(stage, 201);
      }
      if (method === "PUT" && stages[2] === "reorder") {
        pipeline.stages = body.stage_ids.map((id) => pipeline.stages.find((stage) => stage.stage_id === id));
        return response({ items: pipeline.stages });
      }
      if (method === "PATCH") {
        const stage = pipeline.stages.find((item) => item.stage_id === stages[2]);
        return stage ? response(Object.assign(stage, body)) : none();
      }
      if (data.deals.some((deal) => deal.stage_id === stages[2])) return none(409, "Стадия занята");
      pipeline.stages = pipeline.stages.filter((stage) => stage.stage_id !== stages[2]);
      return response({ status: "deleted" });
    }

    if (path === "/api/deals/filter-options") {
      const distinct = new Map(data.deals.map(({ pipeline_id, pipeline_name, stage_id, stage_name }) =>
        [stage_id, { pipeline_id, pipeline_name, stage_id, stage_name }]));
      return response({ items: [...distinct.values()] });
    }
    if (path === "/api/deals/preferences/fields") return response(body || { visible_fields: ["subject", "amount", "deadline_at", "company_id", "contract_url"] });
    const resources = match(path, /^\/api\/(deals|contacts|companies)(?:\/([^/]+))?(?:\/([^/]+))?$/);
    if (resources) {
      const [, type, id, action] = resources;
      const idKey = { deals: "deal_id", contacts: "contact_id", companies: "company_id" }[type];
      const records = data[type];
      if (id === "check-duplicates") {
        const duplicates = records.filter((item) => Object.entries(body).some(([key, value]) => value && item[key]?.toLowerCase() === value.toLowerCase()));
        return response({ duplicates });
      }
      if (!id && method === "GET") {
        const search = q.get("q")?.toLowerCase();
        const sortBy = q.get("sort_by");
        const direction = q.get("sort_dir") === "desc" ? -1 : 1;
        if (type !== "deals") {
          const rows = records.filter((item) => !search || JSON.stringify(item).toLowerCase().includes(search));
          if (sortBy) {
            const value = (item) => type === "contacts" && sortBy === "name"
              ? [item.last_name, item.first_name, item.middle_name].filter(Boolean).join(" ") : item[sortBy];
            rows.sort((a, b) => {
              const first = value(a);
              const second = value(b);
              if (!first || !second) return Number(!first) - Number(!second);
              return direction * String(first).localeCompare(second, "ru");
            });
          }
          return collection(rows, q);
        }
        const status = q.get("status");
        const timeZone = q.get("search_timezone") || "UTC";
        const searchAmount = search?.replace(",", ".").replace(/\s/g, "");
        function matchesDealSearch(item) {
          if (!search) return true;
          const dateText = item.deadline_at ? [
            new Date(item.deadline_at).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone }),
            new Date(item.deadline_at).toLocaleDateString("ru-RU", { timeZone }),
            item.deadline_at.slice(0, 10),
          ] : [];
          const currency = item.currency === "RUB" ? [item.currency, "₽"] : [item.currency];
          const amounts = currency.flatMap((symbol) => [`${Number(item.amount)}${symbol}`, `${Number(item.amount).toFixed(2)}${symbol}`]);
          return [item.title, item.subject, item.pipeline_name, item.stage_name, ...dateText]
            .join(" ").toLowerCase().includes(search) || amounts.join(" ").toLowerCase().includes(searchAmount);
        }
        const rows = records.filter((item) => (
          matchesDealSearch(item)
          && (!q.has("pipeline_id") || item.pipeline_id === q.get("pipeline_id"))
          && (!q.has("stage_id") || item.stage_id === q.get("stage_id"))
          && (!q.has("owner_id") || item.owner_id === q.get("owner_id"))
          && (status === "open" ? ["initial", "normal"].includes(item.stage_kind) : !["won", "lost"].includes(status) || item.stage_kind === status)
          && (!q.has("overdue") || (item.deadline_at && Date.parse(item.deadline_at) < Date.now() && !item.closed_at))
          && (!q.has("amount_min") || Number(item.amount) >= Number(q.get("amount_min")))
          && (!q.has("amount_max") || Number(item.amount) <= Number(q.get("amount_max")))
          && (!q.has("deadline_from") || Date.parse(item.deadline_at) >= Date.parse(q.get("deadline_from")))
          && (!q.has("deadline_to") || Date.parse(item.deadline_at) < Date.parse(q.get("deadline_to")))
        ));
        const sortField = { title: "title", pipeline: "pipeline_name", stage: "stage_name", amount: "amount", deadline: "deadline_at", owner: "owner_id" }[sortBy];
        if (sortField) {
          const value = (row) => sortBy === "owner"
            ? data.users.find((user) => user.user_id === row.owner_id)?.full_name : row[sortField];
          rows.sort((a, b) => {
            const first = value(a);
            const second = value(b);
            if (first == null || second == null) return Number(first == null) - Number(second == null);
            const order = sortField === "amount" ? Number(first) - Number(second) : String(first).localeCompare(second, "ru");
            return direction * order || a.deal_id.localeCompare(b.deal_id);
          });
        }
        return collection(rows, q);
      }
      if (!id && method === "POST") {
        const record = { ...body, [idKey]: `${type}-${++number}` };
        if (type === "deals") {
          const pipeline = data.pipelines.find((item) => item.pipeline_id === body.pipeline_id) || data.pipelines[0];
          const stage = pipeline.stages.find((item) => item.stage_id === body.stage_id) || pipeline.stages[0];
          Object.assign(record, {
            pipeline_id: pipeline.pipeline_id, pipeline_name: pipeline.name, stage_id: stage.stage_id, stage_name: stage.name,
            stage_kind: stage.stage_kind, sort_order: 1000, contacts: body.primary_contact_id ? [{ contact_id: body.primary_contact_id, is_primary: true }] : [],
          });
        }
        records.push(record);
        return response(record, 201);
      }
      const record = records.find((item) => item[idKey] === id);
      if (!record) return none();
      if (action === "move") {
        const pipeline = data.pipelines.find((item) => item.pipeline_id === record.pipeline_id);
        const stage = pipeline.stages.find((item) => item.stage_id === body.stage_id);
        if (!stage) return none(400);
        const activity = { activity_id: `activity-${++number}`, event_type: "deal_stage_changed", entity_id: id,
          payload: { from_stage_name: record.stage_name, to_stage_name: stage.name, actor_name: user.full_name }, created_at: new Date().toISOString() };
        data.activities.push(activity);
        Object.assign(record, { stage_id: stage.stage_id, stage_name: stage.name, stage_kind: stage.stage_kind,
          closed_at: ["won", "lost"].includes(stage.stage_kind) ? new Date().toISOString() : null });
        send(`pipeline:${pipeline.pipeline_id}`, { type: "deal_event", event: activity });
        send(`deal:${id}`, { type: "activity", event: activity });
      } else if (action === "anonymize") {
        Object.assign(record, { is_anonymized: true, first_name: "Обезличенный контакт", last_name: "", middle_name: "", phone: "", email: "" });
      } else if (method === "PATCH") {
        if (type === "deals" && Object.hasOwn(body, "primary_contact_id")) {
          for (const contact of record.contacts) contact.is_primary = contact.contact_id === body.primary_contact_id;
          if (body.primary_contact_id && !record.contacts.some((contact) => contact.is_primary)) {
            record.contacts.push({ contact_id: body.primary_contact_id, is_primary: true });
          }
        }
        Object.assign(record, body);
      } else if (method === "DELETE") {
        data[type] = records.filter((item) => item !== record);
      }
      return response(record);
    }

    const decorateBoard = (board) => {
      const members = board.members || (board.member_ids || []).map((uid) => ({
        user_id: uid,
        board_role: uid === board.creator_id ? "owner" : "member",
      }));
      const memberIds = members.map((m) => m.user_id);
      const isMember = memberIds.includes(user.user_id) || board.creator_id === user.user_id;
      const visibility = board.visibility || "public";
      const boardTasks = data.tasks.filter((t) => t.board_id === board.board_id);
      const overdueCount = boardTasks.filter((t) => t.status !== "done" && t.deadline_at && new Date(t.deadline_at) < new Date()).length;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 204"><rect width="360" height="204" rx="12" fill="#1b1f22"/><rect width="360" height="5" fill="${board.accent_color || "#2563eb"}"/><text x="16" y="28" fill="#e4e7e5" font-size="13">${board.name}</text></svg>`;
      return {
        ...board,
        visibility,
        accent_color: board.accent_color || "#2563eb",
        members,
        member_ids: memberIds,
        member_count: memberIds.length,
        is_member: isMember,
        my_board_role: members.find((m) => m.user_id === user.user_id)?.board_role || (board.creator_id === user.user_id ? "owner" : null),
        can_manage: Boolean(user.permissions?.["*"] || board.creator_id === user.user_id || user.permissions?.["boards.work"]),
        can_invite: Boolean(user.permissions?.["*"] || board.creator_id === user.user_id || user.permissions?.["boards.work"]),
        can_join: visibility === "public" && !isMember,
        task_count: boardTasks.length,
        overdue_count: overdueCount,
        preview_data_uri: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
      };
    };
    const decorateTask = (task) => {
      const board = task.board_id ? data.boards.find((b) => b.board_id === task.board_id) : null;
      const col = board?.columns?.find((c) => c.column_id === task.column_id);
      const ids = Array.isArray(task.assignee_ids) ? task.assignee_ids : (task.assignee_user_id ? [task.assignee_user_id] : []);
      return {
        ...task,
        assignee_ids: ids,
        board_name: board?.name || null,
        board_accent_color: board?.accent_color || null,
        column_name: col?.name || null,
      };
    };

    if (path === "/api/boards/invites/my") {
      const pending = data.boardInvites.filter((inv) => inv.user_id === user.user_id && inv.status === "pending");
      return response({ items: pending });
    }
    const respondInvite = match(path, /^\/api\/boards\/invites\/([^/]+)\/respond$/);
    if (respondInvite && method === "POST") {
      const inv = data.boardInvites.find((i) => i.invite_id === respondInvite[1]);
      if (!inv) return none();
      inv.status = body.action === "accept" ? "accepted" : "declined";
      if (body.action === "accept") {
        const board = data.boards.find((b) => b.board_id === inv.board_id);
        if (board) {
          board.member_ids = [...new Set([...(board.member_ids || []), user.user_id])];
          board.members = [...(board.members || []), { user_id: user.user_id, board_role: inv.board_role || "member" }];
        }
      }
      return response({ status: inv.status, board_id: inv.board_id });
    }
    if (path === "/api/boards" && method === "POST") {
      const cols = (body.columns || ["К выполнению", "В работе", "Готово"]).map((name, i) => ({
        column_id: `col-${++number}-${i}`,
        name,
        status_code: name === "Готово" ? "done" : (name === "В работе" ? "in_progress" : (name === "На проверке" ? "review" : "open")),
      }));
      const memberIds = [...new Set([...(body.member_ids || []), user.user_id])];
      const board = {
        ...body,
        board_id: `board-${++number}`,
        visibility: body.visibility || "public",
        accent_color: body.accent_color || "#2563eb",
        creator_id: user.user_id,
        member_ids: memberIds,
        members: memberIds.map((uid) => ({ user_id: uid, board_role: uid === user.user_id ? "owner" : "member" })),
        columns: cols,
      };
      data.boards.push(board);
      return response(decorateBoard(board), 201);
    }
    if (path === "/api/boards") {
      const visible = data.boards.filter((b) => user.permissions?.["*"] || b.visibility !== "private" || b.creator_id === user.user_id || b.member_ids?.includes(user.user_id));
      return collection(visible.map(decorateBoard), q);
    }
    const boardJoin = match(path, /^\/api\/boards\/([^/]+)\/join$/);
    if (boardJoin && method === "POST") {
      const board = data.boards.find((b) => b.board_id === boardJoin[1]);
      if (!board) return none();
      if (board.visibility === "private" && !user.permissions?.["*"]) return none(403, "Закрытая доска");
      board.member_ids = [...new Set([...(board.member_ids || []), user.user_id])];
      board.members = [...(board.members || []), { user_id: user.user_id, board_role: "member" }];
      return response({ status: "joined", board_id: board.board_id });
    }
    const boardInvites = match(path, /^\/api\/boards\/([^/]+)\/invites$/);
    if (boardInvites) {
      const board = data.boards.find((b) => b.board_id === boardInvites[1]);
      if (!board) return none();
      if (method === "GET") return response({ items: data.boardInvites.filter((i) => i.board_id === board.board_id) });
      const inv = {
        invite_id: `inv-${++number}`,
        board_id: board.board_id,
        board_name: board.name,
        accent_color: board.accent_color || "#2563eb",
        user_id: body.user_id,
        invited_by: user.user_id,
        board_role: body.board_role || "member",
        status: "pending",
      };
      data.boardInvites.push(inv);
      return response(inv, 201);
    }
    const members = match(path, /^\/api\/boards\/([^/]+)\/members(?:\/([^/]+))?$/);
    if (members) {
      const board = data.boards.find((item) => item.board_id === members[1]);
      if (!board) return none();
      if (method === "DELETE" && members[2]) {
        board.member_ids = (board.member_ids || []).filter((uid) => uid !== members[2]);
        board.members = (board.members || []).filter((m) => m.user_id !== members[2]);
        return response({ status: "removed" });
      }
      return response(decorateBoard(Object.assign(board, body)));
    }
    const colAdd = match(path, /^\/api\/boards\/([^/]+)\/columns$/);
    if (colAdd && method === "POST") {
      const board = data.boards.find((b) => b.board_id === colAdd[1]);
      if (!board) return none();
      const col = { column_id: `col-${++number}`, name: body.name, status_code: null };
      board.columns = [...board.columns, col];
      return response(col, 201);
    }
    const colReorder = match(path, /^\/api\/boards\/([^/]+)\/columns\/reorder$/);
    if (colReorder && method === "PATCH") {
      const board = data.boards.find((b) => b.board_id === colReorder[1]);
      if (!board) return none();
      board.columns = body.column_ids.map((cid) => board.columns.find((c) => c.column_id === cid)).filter(Boolean);
      return response({ items: board.columns });
    }
    const colItem = match(path, /^\/api\/boards\/([^/]+)\/columns\/([^/]+)$/);
    if (colItem) {
      const board = data.boards.find((b) => b.board_id === colItem[1]);
      if (!board) return none();
      if (method === "PATCH") {
        const col = board.columns.find((c) => c.column_id === colItem[2]);
        if (col) col.name = body.name;
        return response(col);
      }
      if (method === "DELETE") {
        const fallback = board.columns.find((c) => c.column_id !== colItem[2]);
        data.tasks.forEach((t) => {
          if (t.board_id === board.board_id && t.column_id === colItem[2] && fallback) t.column_id = fallback.column_id;
        });
        board.columns = board.columns.filter((c) => c.column_id !== colItem[2]);
        return response({ status: "deleted" });
      }
    }

    const boardItem = match(path, /^\/api\/boards\/([^/]+)$/);
    if (boardItem) {
      const board = data.boards.find((item) => item.board_id === boardItem[1]);
      if (!board) return none();
      if (method === "DELETE") {
        data.boards = data.boards.filter((b) => b !== board);
        return response({ status: "deleted" });
      }
      if (method === "PATCH") {
        Object.assign(board, body);
        return response(decorateBoard(board));
      }
    }

    if (path === "/api/tasks/employees") {
      const canSee = Boolean(
        user.permissions?.["*"] || user.permissions?.["tasks.view_all"]
        || user.permissions?.["tasks.view_department"] || user.permissions?.["tasks.view_subdepartments"],
      );
      if (!canSee) return none(403, "Недостаточно прав");
      const items = data.users.map((u) => {
        const ut = data.tasks.filter((t) => t.assignee_user_id === u.user_id || t.taken_by_user_id === u.user_id || t.assignee_ids?.includes(u.user_id));
        const active = ut.filter((t) => t.status !== "done");
        const overdue = active.filter((t) => t.deadline_at && new Date(t.deadline_at) < new Date());
        return { ...u, active_count: active.length, overdue_count: overdue.length, in_progress_count: ut.filter((t) => t.status === "in_progress").length };
      });
      return response({ departments: data.departments, items });
    }
    const empDetail = match(path, /^\/api\/tasks\/employees\/([^/]+)$/);
    if (empDetail) {
      const tid = empDetail[1];
      const ut = data.tasks.filter((t) => {
        const matched = t.assignee_user_id === tid || t.taken_by_user_id === tid || t.assignee_ids?.includes(tid);
        if (!matched) return false;
        const board = t.board_id ? data.boards.find((b) => b.board_id === t.board_id) : null;
        if (board?.visibility === "private" && !user.permissions?.["*"] && !board.member_ids?.includes(user.user_id)) return false;
        return true;
      });
      const ub = data.boards.filter((b) => {
        if (b.creator_id !== tid && !b.member_ids?.includes(tid)) return false;
        if (b.visibility === "private" && !user.permissions?.["*"] && !b.member_ids?.includes(user.user_id)) return false;
        return true;
      });
      return response({ user_id: tid, tasks: ut.map(decorateTask), boards: ub.map(decorateBoard) });
    }

    if (path === "/api/tasks") {
      if (method === "POST") {
        const task = {
          ...body,
          task_id: `task-${++number}`,
          status: body.status || "open",
          creator_id: user.user_id,
          assignee_ids: body.assignee_ids || (body.assignee_user_id ? [body.assignee_user_id] : []),
        };
        if (task.board_id && !task.column_id) task.column_id = defaultColumns[0].column_id;
        data.tasks.push(task);
        return response(decorateTask(task), 201);
      }
      const tasks = data.tasks.filter((task) => {
        if (q.get("q") && !task.title.toLowerCase().includes(q.get("q").toLowerCase())) return false;
        if (q.has("board_id")) return task.board_id === q.get("board_id");
        if (q.has("deal_id")) return task.deal_id === q.get("deal_id");
        if (q.get("scope") === "all") return true;
        if (q.get("scope") === "role") return task.assignee_role_id && !task.taken_by_user_id && user.role_ids.includes(task.assignee_role_id);
        if (q.get("scope") === "created") return task.creator_id === user.user_id;
        return task.assignee_user_id === user.user_id || task.taken_by_user_id === user.user_id || task.assignee_ids?.includes(user.user_id);
      });
      return collection(tasks.map(decorateTask), q);
    }
    const taskPath = match(path, /^\/api\/tasks\/([^/]+)(?:\/(claim))?$/);
    if (taskPath) {
      const task = data.tasks.find((item) => item.task_id === taskPath[1]);
      if (!task) return none();
      if (taskPath[2]) {
        if (task.taken_by_user_id) return none(409, "Задача уже взята");
        Object.assign(task, { taken_by_user_id: user.user_id, status: "in_progress" });
      } else if (method === "PATCH") {
        Object.assign(task, body);
      } else if (method === "DELETE") {
        data.tasks = data.tasks.filter((t) => t !== task);
        return response({ status: "deleted" });
      }
      if (task.board_id && (taskPath[2] || body?.status)) {
        task.column_id = body?.column_id || defaultColumns.find((column) => column.status_code === task.status)?.column_id;
      }
      return response(decorateTask(task));
    }

    const chat = match(path, /^\/api\/chats\/(deal|task)\/([^/]+)\/messages$/);
    if (chat) {
      const room = `${chat[1]}:${chat[2]}`;
      const list = data.messages[room] ||= [];
      if (method === "GET") return collection(list, q);
      const message = { message_id: `message-${++number}`, author_name: user.full_name, body: body.body, created_at: new Date().toISOString() };
      list.push(message);
      send(room, { type: "chat_message", entity_type: chat[1], entity_id: chat[2], message });
      for (const member of body.mention_user_ids) {
        const notification = {
          notification_id: `notice-${++number}`, user_id: member, title: `${user.full_name} упомянул вас в чате`,
          is_read: false, created_at: message.created_at, payload: JSON.stringify({ entity_type: chat[1], entity_id: chat[2] }),
        };
        data.notifications.push(notification);
        send("", { type: "notification" }, member);
      }
      return response(message, 201);
    }
    if (path === "/api/activities") return collection(data.activities.filter((item) => item.entity_id === q.get("entity_id")), q);
    if (path === "/api/notifications") return collection(data.notifications.filter((item) => item.user_id === user.user_id), q);
    const notice = match(path, /^\/api\/notifications\/([^/]+)\/read$/);
    if (notice) {
      const item = data.notifications.find((record) => record.notification_id === notice[1]);
      if (item) item.is_read = true;
      return response({ status: "read" });
    }
    return none(404, `Неизвестный запрос теста ${method} ${path}`);
  }

  return {
    data,
    disconnectRoom: (room) => Promise.all(
      [...sockets].filter((connection) => connection.rooms.has(room)).map(({ ws }) => ws.close({ code: 1012 })),
    ),
    async setup(page, userId = "admin") {
      if (userId) await page.addInitScript((id) => {
        if (!localStorage.getItem("crm_auth_token")) localStorage.setItem("crm_auth_token", id);
      }, userId);
      await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
        const request = route.request();
        const token = request.headers().authorization?.replace("Bearer ", "");
        const user = data.users.find((item) => item.user_id === token) || admin;
        const body = request.postData() ? request.postDataJSON() : null;
        await route.fulfill(await handle(request.method(), new URL(request.url()), body, user));
      });
      await page.routeWebSocket(/\/ws\?token=/, (ws) => {
        const connection = { ws, userId: new URL(ws.url()).searchParams.get("token"), rooms: new Set() };
        sockets.add(connection);
        ws.onMessage((text) => {
          const packet = JSON.parse(text);
          if (packet.action === "subscribe") connection.rooms.add(packet.room);
        });
        ws.onClose(() => sockets.delete(connection));
      });
    },
  };
}
