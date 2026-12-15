import assert from "node:assert/strict";
import { test } from "node:test";
import { expandPermissions, togglePermissionWithCascade } from "../../src/utils/permissions.js";

test("широкие права автоматически разворачиваются в более узкие и поддерживают старые ключи", () => {
  const expanded = expandPermissions({ "tasks.work_all": true, "contacts.edit": true });
  assert.equal(expanded["tasks.work_subdepartments"], true);
  assert.equal(expanded["tasks.work_department"], true);
  assert.equal(expanded["tasks.work_own"], true);
  assert.equal(expanded["tasks.view_all"], true);
  assert.equal(expanded["contacts.work"], true);
  assert.equal(expanded["contacts.view"], true);
});

test("снятие более узкого права в матрице отключает зависящие от него широкие права", () => {
  const start = togglePermissionWithCascade({}, "deals.work_all", true);
  assert.equal(start["deals.work_own"], true);
  assert.equal(start["deals.view_all"], true);

  const afterDisableOwn = togglePermissionWithCascade(start, "deals.work_own", false);
  assert.equal(afterDisableOwn["deals.work_own"], false);
  assert.equal(afterDisableOwn["deals.work_department"], false);
  assert.equal(afterDisableOwn["deals.work_subdepartments"], false);
  assert.equal(afterDisableOwn["deals.work_all"], false);
  assert.equal(afterDisableOwn["deals.view_all"], true);
});
