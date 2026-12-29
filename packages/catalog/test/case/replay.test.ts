import { expect, test } from "vitest";

import { replayBody } from "@quasit/catalog/case";

test("a replay sends the case's input and answers, recorded and fixed, and nothing it names live or expects", () => {
  const answers = { "crm/get": [{ input: { id: 1 }, output: { a: 1 } }], "crm/put": [{ output: { ok: true } }] };
  expect(replayBody("a/b", { input: { id: 1 }, live: ["crm/*"], answers, expect: { done: true } })).toEqual({
    task: "a/b",
    input: { id: 1 },
    test: { answers },
  });
});

test("a replay of a case without answers is still a test run, so that no call of it is made", () => {
  expect(replayBody("a/b", { input: {}, live: ["crm/*"], answers: {} })).toEqual({ task: "a/b", input: {}, test: {} });
});
