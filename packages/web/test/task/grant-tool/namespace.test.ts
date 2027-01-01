import { expect, test } from "vitest";

import { namespaceOf } from "../../../src/task/grant-tool/namespace.js";

/** The `pattern` of `namespace` in packages/server/src/engine/tools/key-value-contracts.ts. */
const served = /^[a-z0-9][a-z0-9-]{0,63}$/;

test.each([
  ["ops/Send_mail", "send-mail"],
  ["ops/_-Private", "private"],
  ["ops/_" + "b".repeat(70), "b".repeat(64)],
])("the namespace of the task %s is one the server takes", (task, namespace) => {
  expect(namespaceOf(task)).toBe(namespace);
  expect(namespace).toMatch(served);
});
