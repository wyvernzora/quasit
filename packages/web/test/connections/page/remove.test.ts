import { expect, test } from "vitest";

import { deleteGate } from "../../../src/connections/page/remove.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";
import { answerOf } from "../../support/fake-tasks.js";

const task = (name: string, target: string): TaskEntry => ({
  name,
  driver: "inference",
  description: "",
  path: name,
  tools: [{ alias: "t", target }],
});
const tasks = [task("support/triage", "helpdesk/search"), task("reports/weekly", "survey/request")];

test("Delete is not offered until the tasks are read, nor when their read failed", () => {
  expect(deleteGate({ busy: false }, "crm")).toBe("reading");
  expect(deleteGate({ busy: true }, "crm")).toBe("reading");
  expect(deleteGate({ busy: true, data: answerOf([]) }, "crm")).toBe("reading");
  expect(deleteGate({ busy: false, error: "offline" }, "crm")).toBe("failed");
  expect(deleteGate({ busy: false, data: answerOf([]), error: "offline" }, "crm")).toBe("failed");
});

test("once the tasks are read Delete is refused for the tasks that bind the connection, and offered for none", () => {
  expect(deleteGate({ busy: false, data: answerOf(tasks) }, "helpdesk")).toEqual(["triage"]);
  expect(deleteGate({ busy: false, data: answerOf(tasks) }, "crm")).toEqual([]);
});
