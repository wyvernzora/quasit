import { expect, test, vi } from "vitest";

import { apiServer, call, runs, settledRun } from "../../support/api-workspace.js";
import { echo, withServer } from "../../support/server-workspace.js";

// A run started here starts a TypeScript worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const send = async (body: string, files: Record<string, string> = echo) => {
  const { server, port } = await apiServer(files);
  return { server, port, got: await call(port, "POST", "/runs", body) };
};
const withTest = (test: unknown) => JSON.stringify({ task: "echo", input: {}, test });
const fixed = { output: {} };
const long = "x".repeat(1024);
/** 1,024 characters, and one byte more. */
const wide = "x".repeat(1023) + "é";
const recorded = (count: number) => Array.from({ length: count }, (_, i) => ({ input: { i }, output: {} }));

test.each([
  ["not an object", 1, "/test"],
  ["an array", [], "/test"],
  ["null", null, "/test"],
  ["with another member", { only: [] }, "/test/only"],
  ["with live not a list", { live: "kv/*" }, "/test/live"],
  ["with live over 1,024 targets", { live: Array.from({ length: 1025 }, (_, i) => "t/" + String(i)) }, "/test/live"],
  ["with an empty target", { live: [""] }, "/test/live/0"],
  ["with an empty segment", { live: ["kv//get"] }, "/test/live/0"],
  ["with a leading slash", { live: ["/kv"] }, "/test/live/0"],
  ["with a trailing slash", { live: ["kv/"] }, "/test/live/0"],
  ["with a bare star", { live: ["*"] }, "/test/live/0"],
  ["with a star inside", { live: ["kv/*/get"] }, "/test/live/0"],
  ["with two stars", { live: ["kv/**"] }, "/test/live/0"],
  ["with a control character", { live: ["kv/get\u0000"] }, "/test/live/0"],
  ["with a lone surrogate", { live: ["kv/\ud800"] }, "/test/live/0"],
  ["with a target that is not text", { live: ["kv/get", 1] }, "/test/live/1"],
  ["with a target over 1,024 bytes", { live: [long + "x"] }, "/test/live/0"],
  ["with a prefix grant over 1,024 bytes in all", { live: [long.slice(1) + "/*"] }, "/test/live/0"],
  ["with answers not an object", { answers: [] }, "/test/answers"],
  ["with a target that is not a name", { answers: { "a//b": [fixed] } }, "/test/answers/a~1~1b"],
  ["with answers not a list", { answers: { "kv/get": fixed } }, "/test/answers/kv~1get"],
  ["with an answer not an object", { answers: { "a~b/c": [1] } }, "/test/answers/a~0b~1c/0"],
  ["with an answer of another member", { answers: { t: [{ output: {}, note: 1 }] } }, "/test/answers/t/0/note"],
  ["with an answer without output", { answers: { t: [{ input: {} }] } }, "/test/answers/t/0/output"],
  ["with an output that is not an object", { answers: { t: [{ output: [] }] } }, "/test/answers/t/0/output"],
  ["with an input that is null", { answers: { t: [{ input: null, output: {} }] } }, "/test/answers/t/0/input"],
  ["with an input that is not an object", { answers: { t: [{ input: [1], output: {} }] } }, "/test/answers/t/0/input"],
])(
  "a test %s is refused with 400 invalid naming the rule and the member, and starts no run",
  async (_, plan, member) => {
    const { server, got } = await send(withTest(plan));
    const message = expect.stringMatching(/^body\/test/) as string;
    expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid", message, member } });
    expect(await runs(server)).toEqual([]);
  },
);

// Rules the API document's schema cannot state, which the route checks after it.
test.each([
  ["with a target of 1,024 characters over 1,024 bytes", { live: ["kv/get", wide] }, "/test/live/1"],
  [
    "with an answered target of 1,024 characters over 1,024 bytes",
    { answers: { [wide]: [] } },
    "/test/answers/" + wide,
  ],
  [
    "with two fixed answers for a target",
    { answers: { t: [fixed, { input: {}, ...fixed }, fixed] } },
    "/test/answers/t/2",
  ],
  ["with over 10,000 answers", { answers: { a: recorded(5000), b: recorded(5001) } }, "/test/answers"],
])("a test %s is refused with 400 invalid naming the member alone, and starts no run", async (_, plan, member) => {
  const { server, got } = await send(withTest(plan));
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid", member } });
  expect(await runs(server)).toEqual([]);
});

test("a refused test's message stops before the target the request named, and only its member names it", async () => {
  const { got } = await send(withTest({ answers: { "kv/planted": [{ output: [] }] } }));
  expect(got.json).toEqual({
    code: "invalid",
    message: "body/test/answers must be object",
    member: "/test/answers/kv~1planted/0/output",
  });
});

test.each([
  ["nothing", {}],
  ["1,024 targets in live", { live: Array.from({ length: 1024 }, (_, i) => "t/" + String(i)) }],
  ["10,000 answers", { answers: { a: recorded(5000), b: recorded(5000) } }],
  ["names of 1,024 bytes", { live: [long, long.slice(2) + "/*"], answers: { [long]: [fixed] } }],
])("a test with %s starts a test run", async (_, plan) => {
  const { port, got } = await send(withTest(plan));
  expect(got.status).toBe(202);
  const { runId } = got.json as { runId: string };
  const read = await settledRun(port, runId);
  expect((read.json as { run: unknown }).run).toMatchObject({ status: "succeeded", test: true });
});

test.each([
  ["alone", { task: "echo", overlay: {} }],
  ["with a test", { task: "echo", test: {}, overlay: {} }],
])("without --overlays an overlay %s is refused as overlays_off", async (_, body) => {
  const { server, got } = await send(JSON.stringify(body));
  expect({ status: got.status, json: got.json }).toEqual({ status: 403, json: { code: "overlays_off" } });
  expect(await runs(server)).toEqual([]);
});

test("a test run's body is held to the route's byte ceiling, up to its last byte", async () => {
  const ceiling = 4096;
  const files = withServer(echo, { limits: { maxBytes: ceiling } });
  const sized = (bytes: number) => {
    const body = withTest({ answers: { t: [fixed] } });
    return body.slice(0, -1) + " ".repeat(bytes - Buffer.byteLength(body)) + "}";
  };
  const fits = await send(sized(ceiling), files);
  const over = await send(sized(ceiling + 1), files);
  expect([fits.got.status, over.got.status, over.got.json]).toEqual([202, 413, { code: "limit" }]);
  expect(await runs(over.server)).toEqual([]);
});
