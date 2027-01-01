import { expect, test } from "vitest";

import { refusedField } from "../../../src/workflow/config/refusal.js";

const fields = [
  "name",
  "folder",
  "task",
  "source",
  "every",
  "cron",
  "zone",
  "input",
  "input/mode",
  "with",
  "with/queue",
];
const at = (path: string, index = 2) => refusedField("Some rule at /settings/workflows/" + path, index, fields);

test("a refusal names the field of its path, for the workflow sent at that index", () => {
  expect(at("2/name")).toBe("name");
  expect(at("2/folder")).toBe("folder");
  expect(at("2/task")).toBe("task");
  expect(at("2/trigger/source")).toBe("source");
  expect(at("2/trigger/every")).toBe("every");
  expect(at("2/trigger/with/cron")).toBe("cron");
  expect(at("2/trigger/with/timezone")).toBe("zone");
  expect(at("2/trigger/with/queue")).toBe("with/queue");
  expect(at("2/input/mode/0")).toBe("input/mode");
  expect(at("1/name")).toBeUndefined();
  expect(at("3/name")).toBeUndefined();
});

test("a path inside a fixed input or the poll settings without a field of its own names the fieldset", () => {
  expect(at("2/input")).toBe("input");
  expect(at("2/input/other")).toBe("input");
  expect(at("2/trigger/with/other")).toBe("with");
});
