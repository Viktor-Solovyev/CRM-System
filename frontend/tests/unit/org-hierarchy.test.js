import assert from "node:assert/strict";
import { test } from "node:test";
import { getDepartmentGroups } from "../../src/pages/Company/orgHierarchy.js";

const users = [
  { user_id: "dir", full_name: "Директор", department_ids: [] },
  { user_id: "sales-head", full_name: "Глава продаж", department_ids: ["sales"] },
  { user_id: "b2b-head", full_name: "Глава B2B", department_ids: ["b2b"] },
  { user_id: "b2b-emp", full_name: "Менеджер B2B", department_ids: ["b2b"] },
  { user_id: "support-head", full_name: "Глава сопровождения", department_ids: ["support"] },
];

const departments = [
  { department_id: "sales", name: "Отдел продаж", parent_id: null, head_user_id: "sales-head" },
  { department_id: "b2b", name: "Группа B2B", parent_id: "sales", head_user_id: "b2b-head" },
  { department_id: "support", name: "Сопровождение", parent_id: "sales", head_user_id: "support-head" },
];

test("в отдел входят руководитель отдельно сверху и руководители дочерних отделов внизу", () => {
  const salesGroup = getDepartmentGroups("sales", departments, users, "dir");
  assert.equal(salesGroup.leaderLabel, "Руководитель");
  assert.equal(salesGroup.leader?.user_id, "sales-head");
  assert.deepEqual(salesGroup.employees.map((u) => u.user_id), ["b2b-head", "support-head"]);
  assert.deepEqual(salesGroup.childHeadDepartments.get("b2b-head"), ["Группа B2B"]);
  assert.deepEqual(salesGroup.allMembers.map((u) => u.user_id), ["sales-head", "b2b-head", "support-head"]);

  const b2bGroup = getDepartmentGroups("b2b", departments, users, "dir");
  assert.equal(b2bGroup.leader?.user_id, "b2b-head");
  assert.deepEqual(b2bGroup.employees.map((u) => u.user_id), ["b2b-emp"]);
});

test("в карточке компании директор стоит отдельно сверху, остальные сотрудники ниже", () => {
  const rootGroup = getDepartmentGroups("", departments, users, "dir");
  assert.equal(rootGroup.leaderLabel, "Директор");
  assert.equal(rootGroup.leader?.user_id, "dir");
  assert.deepEqual(
    rootGroup.employees.map((u) => u.user_id),
    ["sales-head", "b2b-head", "b2b-emp", "support-head"],
  );
  assert.equal(rootGroup.allMembers.length, 5);
});
