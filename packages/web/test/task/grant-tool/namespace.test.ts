import { expect, test } from "vitest";

import { isNamespace, namespaceOf } from "../../../src/task/grant-tool/namespace.js";

/** The `pattern` of `namespace` in packages/server/src/engine/tools/key-value-contracts.ts. */
const served = /^[a-z0-9][a-z0-9-]{0,63}$/;

test.each([
  ["helpdesk/triage", "triage"],
  ["ops/Send_mail", "send-mail"],
  ["ops/v1.2", "v1-2"],
  ["ops/_-Private", "private"],
  ["ops/" + "a".repeat(70), "a".repeat(64)],
  ["ops/_" + "b".repeat(70), "b".repeat(64)],
])("the namespace of the task %s is one the server takes", (task, namespace) => {
  expect(namespaceOf(task)).toBe(namespace);
  expect(namespace).toMatch(served);
});

test("the field takes exactly what the server does", () => {
  const taken = ["a", "0", "a-", "send-mail", "a".repeat(64)];
  const refused = ["", " ", "-a", "Send", "send_mail", "a b", "a.b", "é", "a\n", "a".repeat(65)];
  expect([...taken, ...refused].filter(isNamespace)).toEqual(taken);
  expect([...taken, ...refused].filter(each => served.test(each))).toEqual(taken);
});
