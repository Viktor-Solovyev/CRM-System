import assert from "node:assert/strict";
import { test } from "node:test";
import { columnForTask, columnStatus } from "../../src/pages/Tasks/taskStatus.js";
import { deadlineFromDate, isOverdue, localDateInput } from "../../src/utils/format.js";

const columns = [
  { column_id: "a", name: "К выполнению" },
  { column_id: "b", name: "В работе" },
  { column_id: "c", name: "Готово" },
  { column_id: "d", name: "Пользовательская колонка" },
];

test("доска показывает сохранённый статус задачи, в том числе при старой привязке к колонке", () => {
  assert.equal(columnStatus(columns[2]), "done");
  assert.equal(columnStatus(columns[3]), null);
  assert.equal(columnForTask({ status: "done", column_id: "a" }, columns).column_id, "c");
  assert.equal(columnForTask({ status: "in_progress", column_id: null }, columns).column_id, "b");
  assert.equal(columnForTask({ status: "open", column_id: "d" }, columns).column_id, "d");
});

test("дата дедлайна сохраняет локальный день и заканчивается в 23:59:59", () => {
  const end = new Date(deadlineFromDate("2031-05-10"));
  assert.equal(localDateInput(end), "2031-05-10");
  assert.equal(end.getHours(), 23);
  assert.equal(end.getMinutes(), 59);
  assert.equal(end.getSeconds(), 59);
  assert.equal(deadlineFromDate(""), null);
  assert.equal(isOverdue("2001-01-01T00:00:00Z", true), false);
});
