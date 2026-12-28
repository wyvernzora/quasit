import { expect, test } from "vitest";

import { checkBody, runBody } from "../../src/editor/requests.js";

const plan = { input: '{"id": 7}', live: " tickets/get \n\nsupport/*\n", answers: '{"crm/note": [{"output": {}}]}' };

test("a check sends the changes as the overlay, and an empty body without changes", () => {
  expect(JSON.stringify(checkBody({ "tasks/a/task.ts": "x\n", "tasks/b/task.ts": null }))).toBe(
    '{"overlay":{"tasks/a/task.ts":"x\\n","tasks/b/task.ts":null}}',
  );
  expect(JSON.stringify(checkBody(undefined))).toBe("{}");
});

test("a test run sends the task, the input, the test plan and the changes, and always a test", () => {
  expect(JSON.stringify(runBody("support/route", plan, { "tasks/a/task.ts": "x\n" }))).toBe(
    '{"task":"support/route","input":{"id":7},"test":{"live":["tickets/get","support/*"],' +
      '"answers":{"crm/note":[{"output":{}}]}},"overlay":{"tasks/a/task.ts":"x\\n"}}',
  );
  expect(JSON.stringify(runBody("echo", { input: "{}", live: "", answers: " " }, undefined))).toBe(
    '{"task":"echo","input":{},"test":{"live":[],"answers":{}}}',
  );
});
