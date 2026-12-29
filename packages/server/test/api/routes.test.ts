import { expect, test, vi } from "vitest";

import { type GitRepository, taskSources } from "@quasit/catalog";
import {
  type AssistantPart,
  codes,
  createEngine,
  type Engine,
  inMemoryCatalog,
  inMemoryRunStore,
  QuasitError,
  RunError,
  type RunEvent,
  type RunHandle,
  type RunReader,
  runReader,
  runStatuses,
  type RunSummary,
  type TaskCatalog,
} from "@quasit/core";

import { apiApp } from "../../src/api/app.js";
import { heldResponse } from "../support/api-document.js";

vi.mock("@quasit/catalog", async original => ({
  ...(await original<typeof import("@quasit/catalog")>()),
  taskSources: vi.fn(),
}));

const secret = "planted-secret-7f3a";

/** The body as JSON, or as the text itself when it is not JSON, so that an assertion shows what came back. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

interface Stubs {
  start?: (task: string, input: object) => Promise<RunHandle>;
  tasks?: () => Promise<{ tasks: ReadonlyMap<string, unknown> }>;
  reader?: RunReader;
  ready?: boolean;
  repository?: GitRepository;
}

/** The API's app over stubs: an engine whose runs succeed, a catalog holding `echo` and an empty history. */
function stubApp(stubs: Stubs = {}) {
  const handle = { runId: "r1", result: Promise.resolve({ runId: "r1", output: {} }), settled: Promise.resolve() };
  const start = vi.fn(stubs.start ?? (() => Promise.resolve(handle)));
  const snapshot = stubs.tasks ?? (() => Promise.resolve({ tasks: new Map([["echo", {}]]) }));
  const app = apiApp(
    {
      engine: { start } as unknown as Engine,
      tasks: { snapshot } as unknown as TaskCatalog,
      reader: stubs.reader ?? runReader(inMemoryRunStore(), () => true),
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 64,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.resolve({ tools: [], unreachable: [], unusable: [] }),
    },
    () => stubs.ready ?? true,
    undefined,
    stubs.repository && { repository: stubs.repository, commit: () => undefined },
  );
  /** One request from a loopback page. `headers` override the defaults, and an undefined value removes one. */
  const ask = async (
    method: string,
    path: string,
    body?: string | Uint8Array | ReadableStream,
    headers: Record<string, string | undefined> = {},
  ) => {
    const sent = new Headers({ host: "localhost:8080", "content-type": "application/json" });
    for (const [name, value] of Object.entries(headers)) {
      if (value === undefined) {
        sent.delete(name);
      } else {
        sent.set(name, value);
      }
    }
    // A stream is sent without a length, as a chunked upload is.
    const stream = body instanceof ReadableStream && { duplex: "half" as const };
    const response = await heldResponse(
      method,
      path,
      await app.request(path, { method, headers: sent, ...(body !== undefined && { body }), ...stream }),
    );
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      text,
      json: parsed(text),
    };
  };
  return { ask, start };
}

const post = (body: string) => ["POST", "/runs", body] as const;

test("every answer is JSON, is never cached and carries no Access-Control header", async () => {
  const { ask } = stubApp();
  const answers = await Promise.all([
    ask(...post('{"task":"echo"}')),
    ask("GET", "/runs"),
    ask(...post("[]")),
    ask("GET", "/runs", undefined, { host: "evil.example" }),
    ask("GET", "/nowhere"),
    ask("DELETE", "/runs"),
    ask(...post('{"task":"echo","input":{"pad":"' + "x".repeat(64) + '"}}')),
    ask("POST", "/runs", '{"task":"echo"}', { "content-type": "text/plain" }),
    ask("OPTIONS", "/runs", undefined, { origin: "http://evil.example", "access-control-request-method": "POST" }),
  ]);
  expect(answers.map(answer => answer.status)).toEqual([202, 200, 400, 403, 404, 405, 413, 415, 405]);
  for (const { headers, json } of answers) {
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("content-type")).toMatch(/^application\/json/);
    expect([...headers.keys()].filter(name => name.startsWith("access-control-"))).toEqual([]);
    expect(json).toBeTypeOf("object");
  }
});

test.each([
  undefined,
  "",
  "evil.example",
  "evil.example:8080",
  "localhost.evil.example",
  "localhost@evil.example",
  "[::2]",
])("the app on its own refuses a Host of %j with 403 forbidden", async host => {
  const { ask, start } = stubApp();
  const got = await ask("POST", "/runs", '{"task":"echo"}', { host });
  expect({ status: got.status, json: got.json }).toEqual({ status: 403, json: { code: "forbidden" } });
  expect(start).not.toHaveBeenCalled();
});

test.each(["localhost", "LOCALHOST:8080", "127.0.0.1", "127.0.0.1:1", "[::1]", "[::1]:9"])(
  "a Host of %j is served",
  async host => {
    expect((await stubApp().ask("GET", "/runs", undefined, { host })).status).toBe(200);
  },
);

test("every request is answered 503 unavailable until start-up has completed, a foreign Host still 403", async () => {
  const { ask, start } = stubApp({ ready: false });
  for (const [method, path] of [
    ["GET", "/runs"],
    ["GET", "/runs/r1"],
    ["POST", "/runs"],
  ] as const) {
    expect((await ask(method, path, method === "POST" ? '{"task":"echo"}' : undefined)).json).toEqual({
      code: "unavailable",
    });
  }
  expect((await ask("GET", "/runs")).status).toBe(503);
  expect((await ask("GET", "/runs", undefined, { host: "evil.example" })).status).toBe(403);
  expect(start).not.toHaveBeenCalled();
});

test.each([
  undefined,
  "text/plain",
  "application/x-www-form-urlencoded",
  "multipart/form-data; boundary=x",
  "application/jsonx",
  "application/vnd.api+json",
  "json",
  "application/json-patch+json",
])("a POST of media type %j is refused with 415", async type => {
  const { ask, start } = stubApp();
  // Bytes, because a string body would be given a media type of its own.
  const got = await ask("POST", "/runs", new TextEncoder().encode('{"task":"echo"}'), { "content-type": type });
  expect({ status: got.status, json: got.json }).toEqual({ status: 415, json: { code: "unsupported_media_type" } });
  expect(start).not.toHaveBeenCalled();
});

test.each(["application/json", "Application/JSON; charset=utf-8"])("a POST of media type %j is read", async type => {
  expect((await stubApp().ask("POST", "/runs", '{"task":"echo"}', { "content-type": type })).status).toBe(202);
});

test.each([
  ["", "must have required property 'body'"],
  ["[]", "body must be object"],
  ['"echo"', "body must be object"],
  ["null", "body must be object"],
  ["1", "body must be object"],
  ["{}", "body must have required property 'task'"],
  ['{"task":1}', "body/task must be string"],
  ['{"task":null}', "body/task must be string"],
  ['{"task":"echo","extra":1}', "body must NOT have additional properties"],
  ['{"task":"echo","__proto__":{}}', "body must NOT have additional properties"],
  ['{"task":"echo","input":[]}', "body/input must be object"],
  ['{"task":"echo","input":null}', "body/input must be object"],
  ['{"task":"echo","input":"x"}', "body/input must be object"],
  ['{"task":"echo"', "body must be object"],
])("the body %j is refused with 400 invalid and the rule it breaks", async (body, message) => {
  const { ask, start } = stubApp();
  const got = await ask(...post(body));
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid", message } });
  expect(start).not.toHaveBeenCalled();
});

test("a run is started with its input, which defaults to an empty object, and answered 202 with its ID", async () => {
  const { ask, start } = stubApp();
  expect((await ask(...post('{"task":"echo"}'))).json).toEqual({ runId: "r1" });
  const got = await ask(...post('{"task":"echo","input":{"a":[1]}}'));
  expect({ status: got.status, json: got.json }).toEqual({ status: 202, json: { runId: "r1" } });
  expect(start.mock.calls).toEqual([
    ["echo", {}, { origin: "request" }],
    ["echo", { a: [1] }, { origin: "request" }],
  ]);
});

test("a task the catalog does not hold is answered 404 not_found and never reaches the engine", async () => {
  const { ask, start } = stubApp();
  const got = await ask(...post('{"task":"missing"}'));
  expect({ status: got.status, json: got.json }).toEqual({ status: 404, json: { code: "not_found" } });
  expect(start).not.toHaveBeenCalled();
});

test.each([
  [codes.busy, 503, { code: codes.busy, runId: "r9" }],
  [codes.closed, 503, { code: codes.closed }],
  [codes.unavailable, 503, { code: codes.unavailable, runId: "r9" }],
  [codes.limit, 413, { code: codes.limit, runId: "r9" }],
  [codes.invalid, 400, { code: codes.invalid, runId: "r9" }],
  [codes.timeout, 504, { code: codes.timeout, runId: "r9" }],
  [codes.cancelled, 500, { code: codes.internal, runId: "r9" }],
  [codes.internal, 500, { code: codes.internal, runId: "r9" }],
] as const)("an engine that refuses the run with %s is answered %i", async (code, status, json) => {
  const { ask } = stubApp({ start: () => Promise.reject(new RunError(code, "r9", false)) });
  const got = await ask(...post('{"task":"echo"}'));
  expect({ status: got.status, json: got.json }).toEqual({ status, json });
});

test("a refusal that is not a Quasit error is answered 500 internal and quotes nothing", async () => {
  const { ask } = stubApp({ start: () => Promise.reject(new Error(secret)) });
  const got = await ask(...post('{"task":"echo"}'));
  expect({ status: got.status, text: got.text }).toEqual({ status: 500, text: JSON.stringify({ code: "internal" }) });
});

test("a body over the byte ceiling is answered 413 limit, with or without a Content-Length", async () => {
  const { ask, start } = stubApp();
  const body = '{"task":"echo"}' + " ".repeat(64);
  const sized = await ask(...post(body), { "content-length": String(Buffer.byteLength(body)) });
  const stream = new Blob([body]).stream();
  const response = await stubApp().ask("POST", "/runs", stream, { "content-length": undefined });
  expect([sized.status, sized.json, response.status, response.json]).toEqual([
    413,
    { code: "limit" },
    413,
    { code: "limit" },
  ]);
  expect(start).not.toHaveBeenCalled();
  expect((await ask(...post('{"task":"echo"}' + " ".repeat(49)))).status).toBe(202);
});

test("GET /runs/<runId> answers a hidden payload, a model's text and its malformed call as history holds them", async () => {
  const started = { type: "started", at: 1, driver: "typescript", name: "echo" } as const;
  const content: AssistantPart[] = [
    { type: "text", text: "Looking it up." },
    { type: "toolCall", id: "c1", name: "lookup", arguments: {}, malformed: true },
  ];
  const events: RunEvent[] = [
    { ...started, invocationId: "i1", position: 0, input: { redacted: true } },
    { ...started, invocationId: "i2", position: 1, input: { value: { a: [null] }, redactedPaths: [["a", "0"]] } },
    { type: "message", at: 2, invocationId: "i1", message: { role: "assistant", content, stopReason: "toolUse" } },
  ];
  const read = () => Promise.resolve({ ...summary("r1", 1), events });
  const got = await stubApp({ reader: { ...listing([]), read } }).ask("GET", "/runs/r1");
  expect(got.json).toEqual({ run: summary("r1", 1), events });
});

const notInteger = "query/limit must be integer";

test.each([
  ["0", "query/limit must be >= 1"],
  ["501", "query/limit must be <= 500"],
  ["-1", "query/limit must be >= 1"],
  ["1.5", notInteger],
  ["abc", notInteger],
  ["", notInteger],
  ["01", notInteger],
  ["1e2", notInteger],
  [" 5", notInteger],
])("GET /runs?limit=%j is refused with 400 and the rule it breaks", async (limit, message) => {
  const got = await stubApp().ask("GET", "/runs?limit=" + encodeURIComponent(limit));
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid", message } });
});

test("GET /runs lists summaries newest first, 50 by default and at most the limit", async () => {
  const store = inMemoryRunStore();
  // Created out of order, so the order of the answer comes from the start times.
  for (const index of Array.from({ length: 600 }, (_, i) => (i * 7) % 600)) {
    await store.create({ runId: `run-${String(index)}`, task: "echo", startedAt: 1000 + index });
  }
  const { ask } = stubApp({ reader: runReader(store, () => true) });
  const ids = async (query: string) =>
    ((await ask("GET", "/runs" + query)).json as { runs: { runId: string }[] }).runs.map(run => run.runId);
  const newest = (count: number) => Array.from({ length: count }, (_, i) => `run-${String(599 - i)}`);
  expect(await ids("")).toEqual(newest(50));
  expect(await ids("?limit=1")).toEqual(newest(1));
  expect(await ids("?limit=500")).toEqual(newest(500));
  expect((await ask("GET", "/runs?limit=1")).json).toEqual({
    runs: [{ runId: "run-599", task: "echo", startedAt: 1599, status: "running" }],
    next: expect.any(String) as string,
  });
});

/** A reader over the summaries given, read afresh on each request, so a test can change history between pages. */
function listing(summaries: RunSummary[]): RunReader {
  return {
    async *list() {
      for (const summary of [...summaries]) {
        yield Promise.resolve(summary);
      }
    },
    read: () => Promise.resolve(undefined),
  };
}

const summary = (runId: string, startedAt: number, more: Partial<RunSummary> = {}): RunSummary => ({
  runId,
  task: "echo",
  startedAt,
  status: "succeeded",
  ...more,
});

/** Every page of a query, following `next` from the first, with the cursors seen. */
async function pages(ask: ReturnType<typeof stubApp>["ask"], query: string) {
  const seen: string[][] = [];
  let next: string | undefined;
  do {
    const got = await ask("GET", "/runs?" + query + (next === undefined ? "" : "&after=" + next));
    expect(got.status).toBe(200);
    const page = got.json as { runs: RunSummary[]; next?: string };
    seen.push(page.runs.map(run => run.runId));
    next = page.next;
  } while (next !== undefined && seen.length < 100);
  return seen;
}

test("GET /runs keeps only the runs of the task, the status and the kind asked for, each alone and together", async () => {
  const { ask } = stubApp({
    reader: listing([
      summary("a1", 1, { task: "a" }),
      summary("a2", 2, { task: "a", status: "failed" }),
      summary("a3", 3, { task: "a", status: "failed", test: true }),
      summary("ab", 4, { task: "ab", status: "failed", test: true }),
      summary("b1", 5, { task: "b", test: true }),
      summary("b2", 6, { task: "a/b", status: "interrupted" }),
    ]),
  });
  const ids = async (query: string) =>
    ((await ask("GET", "/runs?" + query)).json as { runs: { runId: string }[] }).runs.map(run => run.runId);
  expect(await ids("task=a")).toEqual(["a3", "a2", "a1"]);
  expect(await ids("status=failed")).toEqual(["ab", "a3", "a2"]);
  expect(await ids("test=true")).toEqual(["b1", "ab", "a3"]);
  expect(await ids("test=false")).toEqual(["b2", "a2", "a1"]);
  expect(await ids("task=a&status=failed")).toEqual(["a3", "a2"]);
  expect(await ids("task=a&status=failed&test=false")).toEqual(["a2"]);
  expect(await ids("task=a&status=failed&test=true")).toEqual(["a3"]);
  expect(await ids("task=b&status=failed")).toEqual([]);
  expect(await ids("status=interrupted")).toEqual(["b2"]);
  expect(await ids("task=a%2Fb")).toEqual(["b2"]);
});

test("GET /runs keeps only the runs of the workflow asked for, by its ID, whatever the workflow was named", async () => {
  const id = "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11";
  const other = "7b0e3a52-2f4c-4f7e-8d55-1c9e0a6b3f21";
  const { ask } = stubApp({
    reader: listing([
      summary("w1", 1, { workflow: { id, name: "tickets-quick" } }),
      summary("w2", 2, { workflow: { id, name: "tickets-renamed" }, status: "failed" }),
      summary("o1", 3, { workflow: { id: other, name: "tickets-quick" } }),
      summary("p1", 4),
    ]),
  });
  const ids = async (query: string) =>
    ((await ask("GET", "/runs?" + query)).json as { runs: { runId: string }[] }).runs.map(run => run.runId);
  expect(await ids("workflow=" + id)).toEqual(["w2", "w1"]);
  expect(await ids("workflow=" + id + "&status=failed")).toEqual(["w2"]);
  expect(await ids("workflow=" + other)).toEqual(["o1"]);
  expect(await ids("workflow=tickets-quick")).toEqual([]);
});

test("GET /runs keeps only the runs of the origin asked for, alone and together with the task and the kind", async () => {
  const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
  const { ask } = stubApp({
    reader: listing([
      summary("r1", 1, { origin: "request" }),
      summary("r2", 2, { origin: "request", test: true }),
      summary("r3", 3, { origin: "request", task: "a", workflow }),
      summary("t1", 4, { origin: "trigger", workflow }),
      summary("t2", 5, { origin: "trigger", task: "a", workflow }),
      summary("f1", 6, { origin: "failure", task: "a", failedRun: "t2" }),
      summary("n1", 7),
    ]),
  });
  const ids = async (query: string) =>
    ((await ask("GET", "/runs?" + query)).json as { runs: { runId: string }[] }).runs.map(run => run.runId);
  expect(await ids("origin=request")).toEqual(["r3", "r2", "r1"]);
  expect(await ids("origin=trigger")).toEqual(["t2", "t1"]);
  expect(await ids("origin=failure")).toEqual(["f1"]);
  expect(await ids("origin=request&task=a")).toEqual(["r3"]);
  expect(await ids("origin=request&test=true")).toEqual(["r2"]);
  expect(await ids("origin=request&test=false&task=echo")).toEqual(["r1"]);
  expect(await ids("origin=trigger&task=a&test=false")).toEqual(["t2"]);
  expect(await ids("origin=failure&test=true")).toEqual([]);
  expect(await ids("origin=request&workflow=" + workflow.id)).toEqual(["r3"]);
});

test("GET /runs accepts every status a run summary can carry", async () => {
  const reader = listing(runStatuses.map((status, index) => summary(status, index, { status })));
  const { ask } = stubApp({ reader });
  for (const status of runStatuses) {
    const got = await ask("GET", "/runs?status=" + status);
    expect({ status: got.status, json: got.json }).toEqual({
      status: 200,
      json: { runs: [summary(status, runStatuses.indexOf(status), { status })] },
    });
  }
});

test("GET /runs pages through every run exactly once in order, and through only the matching runs", async () => {
  // Out of order, with many start times shared, so that ties fall on page boundaries.
  const all = Array.from({ length: 47 }, (_, i) =>
    summary(`run-${String((i * 13) % 47)}`, Math.floor(i / 4), {
      ...(i % 3 === 0 && { task: "other" }),
    }),
  );
  const order = (runs: RunSummary[]) =>
    [...runs].sort((a, b) => b.startedAt - a.startedAt || (a.runId < b.runId ? 1 : -1)).map(run => run.runId);
  const { ask } = stubApp({ reader: listing(all) });
  const seen = await pages(ask, "limit=5");
  expect(seen.slice(0, -1).every(page => page.length === 5)).toBe(true);
  expect(seen.flat()).toEqual(order(all));
  const echo = all.filter(run => run.task === "echo");
  expect(echo).toHaveLength(31);
  const filtered = await pages(ask, "limit=4&task=echo");
  expect(filtered.flat()).toEqual(order(echo));
  expect(filtered.map(page => page.length)).toEqual([4, 4, 4, 4, 4, 4, 4, 3]);
});

test("GET /runs breaks a tie in start time by run ID across a page boundary, and leaves next off a full last page", async () => {
  const other = summary("e", 1, { task: "other" });
  const { ask } = stubApp({
    reader: listing([summary("b", 7), summary("d", 7), summary("a", 7), summary("c", 7), other]),
  });
  // `pages` stops at the first page without `next`, so the count of pages shows where `next` was left off.
  expect(await pages(ask, "limit=2")).toEqual([["d", "c"], ["b", "a"], ["e"]]);
  expect(await pages(ask, "limit=5")).toEqual([["d", "c", "b", "a", "e"]]);
  // Only matching runs count toward `next`, so it is off a full last page that only another task's run follows.
  expect(await pages(ask, "limit=2&task=echo")).toEqual([
    ["d", "c"],
    ["b", "a"],
  ]);
  const first = (await ask("GET", "/runs?limit=4")).json as { runs: RunSummary[]; next: string };
  expect(first.runs.map(run => run.runId)).toEqual(["d", "c", "b", "a"]);
  expect((await ask("GET", "/runs?limit=1&after=" + first.next)).json).toEqual({ runs: [other] });
  expect((await ask("GET", "/runs?after=" + first.next + "&task=echo")).json).toEqual({ runs: [] });
});

test("GET /runs pages after the cursor's run although runs started since and the run itself is gone", async () => {
  const history = [summary("r1", 10), summary("r2", 20), summary("r3", 30), summary("r4", 40)];
  const { ask } = stubApp({ reader: listing(history) });
  const first = (await ask("GET", "/runs?limit=2")).json as { runs: RunSummary[]; next: string };
  expect(first.runs.map(run => run.runId)).toEqual(["r4", "r3"]);
  history.push(summary("r5", 50), summary("r6", 40));
  expect((await ask("GET", "/runs?limit=2&after=" + first.next)).json).toEqual({
    runs: [summary("r2", 20), summary("r1", 10)],
  });
  history.splice(2, 1);
  expect((await ask("GET", "/runs?limit=1&after=" + first.next)).json).toEqual({
    runs: [summary("r2", 20)],
    next: expect.any(String) as string,
  });
});

const cursor = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

const allowed = "must be equal to one of the allowed values";
const once = "must be string";
const empty = "must NOT have fewer than 1 characters";
const alphabet = 'query/after must match pattern "^[A-Za-z0-9_-]+$"';

test.each([
  ["limit=1&limit=2", notInteger],
  ["task=", "query/task " + empty],
  ["task", "query/task " + empty],
  ["task=a&task=b", "query/task " + once],
  ["status=", "query/status " + allowed],
  ["status=bogus", "query/status " + allowed],
  ["status=Running", "query/status " + allowed],
  ["status=failed&status=failed", "query/status " + once],
  ["test=", "query/test " + allowed],
  ["test=yes", "query/test " + allowed],
  ["test=1", "query/test " + allowed],
  ["test=true&test=false", "query/test " + once],
  ["workflow=", "query/workflow " + empty],
  ["workflow=a&workflow=b", "query/workflow " + once],
  ["origin=", "query/origin " + allowed],
  ["origin=bogus", "query/origin " + allowed],
  ["origin=Request", "query/origin " + allowed],
  ["origin=failure&origin=failure", "query/origin " + once],
  ["origin=request&origin=trigger", "query/origin " + once],
  ["after=", alphabet],
  ["after=%21" + cursor([1, "r1"]), alphabet],
  ["after=" + cursor([1, "r".repeat(400)]), "query/after must NOT have more than 512 characters"],
  ["after=" + cursor([1, "r1"]) + "&after=" + cursor([1, "r1"]), "query/after " + once],
])("GET /runs?%s is refused with 400 and the rule it breaks", async (query, message) => {
  const got = await stubApp().ask("GET", "/runs?" + query);
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid", message } });
});

test.each([
  "after=" + Buffer.from("not json").toString("base64url"),
  "after=" + cursor({ startedAt: 1, runId: "r1" }),
  "after=" + cursor([1]),
  "after=" + cursor([1, "r1", 2]),
  "after=" + cursor(["1", "r1"]),
  "after=" + cursor([1, 1]),
])("GET /runs?%s, no cursor the route can read, is refused with 400 and no message", async query => {
  const got = await stubApp().ask("GET", "/runs?" + query);
  expect({ status: got.status, json: got.json }).toEqual({ status: 400, json: { code: "invalid" } });
});

test("GET /runs ignores a parameter it does not know, given once or twice", async () => {
  const { ask } = stubApp({ reader: listing([summary("r1", 1)]) });
  for (const query of ["?foo=bar", "?foo=bar&foo=baz", "?foo="]) {
    const got = await ask("GET", "/runs" + query);
    expect({ status: got.status, json: got.json }).toEqual({ status: 200, json: { runs: [summary("r1", 1)] } });
  }
});

test("GET /runs/<runId> answers the summary and the events as the reader returns them, or 404", async () => {
  const store = inMemoryRunStore();
  await store.create({ runId: "r1", task: "echo", startedAt: 5 });
  await store.append("r1", { type: "ended", at: 6, status: "failed", error: codes.tool });
  const reader = runReader(store, () => true);
  const { ask } = stubApp({ reader });
  const trace = await reader.read("r1");
  expect((await ask("GET", "/runs/r1")).json).toEqual({
    run: { runId: "r1", task: "echo", startedAt: 5, status: "failed", endedAt: 6 },
    events: trace?.events,
  });
  for (const path of ["/runs/r2", "/runs/..%2Fr1", "/runs/%20"]) {
    const got = await ask("GET", path);
    expect({ status: got.status, json: got.json }).toEqual({ status: 404, json: { code: "not_found" } });
  }
});

test("GET /runs and GET /runs/<runId> show the commit of a run that has one and no commit key otherwise", async () => {
  const store = inMemoryRunStore();
  const echo = {
    revision: "echo-v1",
    manifest: {
      name: "echo",
      driver: "test",
      description: "echo",
      input: { type: "object" },
      output: { type: "object" },
    },
    artifact: { version: 1, payload: {} },
  };
  const driver = {
    versions: [1],
    open: () => Promise.resolve({ run: () => Promise.resolve({}), dispose: () => Promise.resolve() }),
    close: () => Promise.resolve(),
  };
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const run = (tasks: TaskCatalog) =>
    createEngine({ tasks, drivers: { test: driver }, history: { store, canRead: () => true } }).invoke("echo", {});
  const pinned = await run(inMemoryCatalog([echo], commit));
  const unpinned = await run(inMemoryCatalog([echo]));
  const { ask } = stubApp({ reader: runReader(store, () => true) });
  const { runs } = (await ask("GET", "/runs")).json as { runs: { runId: string }[] };
  expect(runs.find(summary => summary.runId === pinned.runId)).toMatchObject({ task: "echo", commit });
  const listed = runs.find(summary => summary.runId === unpinned.runId);
  expect(listed).toMatchObject({ task: "echo", status: "succeeded" });
  expect(Object.keys(listed ?? {})).not.toContain("commit");
  const read = async (runId: string) => ((await ask("GET", "/runs/" + runId)).json as { run: object }).run;
  expect(await read(pinned.runId)).toMatchObject({ runId: pinned.runId, task: "echo", status: "succeeded", commit });
  const plain = await read(unpinned.runId);
  expect(plain).toMatchObject({ runId: unpinned.runId, task: "echo", status: "succeeded" });
  expect(Object.keys(plain)).not.toContain("commit");
});

test("GET /runs and GET /runs/<runId> show the workflow of a run that has one and no workflow key otherwise", async () => {
  const store = inMemoryRunStore();
  const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
  await store.create({ runId: "r1", task: "echo", startedAt: 5, workflow });
  await store.create({ runId: "r2", task: "echo", startedAt: 6 });
  const { ask } = stubApp({ reader: runReader(store, () => true) });
  const { runs } = (await ask("GET", "/runs")).json as { runs: { runId: string }[] };
  expect(runs).toEqual([
    { runId: "r2", task: "echo", startedAt: 6, status: "running" },
    { runId: "r1", task: "echo", startedAt: 5, status: "running", workflow },
  ]);
  const read = async (runId: string) => ((await ask("GET", "/runs/" + runId)).json as { run: object }).run;
  expect(await read("r1")).toEqual({ runId: "r1", task: "echo", startedAt: 5, status: "running", workflow });
  expect(Object.keys(await read("r2"))).not.toContain("workflow");
});

test("GET /runs/<runId> keeps the reader's warning about a partial write", async () => {
  const trace = {
    runId: "r1",
    task: "echo",
    startedAt: 5,
    status: "running",
    events: [],
    incompleteTail: true,
  } as const;
  const reader: RunReader = {
    list: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error()) }) }),
    read: () => Promise.resolve(trace),
  };
  expect((await stubApp({ reader }).ask("GET", "/runs/r1")).json).toEqual({
    run: { runId: "r1", task: "echo", startedAt: 5, status: "running" },
    events: [],
    incompleteTail: true,
  });
});

test("HEAD answers with the headers GET would send and no body", async () => {
  const got = await stubApp().ask("HEAD", "/runs");
  expect([got.status, got.text, got.headers.get("cache-control"), got.headers.get("content-type")]).toEqual([
    200,
    "",
    "no-store",
    "application/json",
  ]);
});

test.each(["/run", "/runs/", "/runs/r1/events", "/healthz"])("GET %s is answered 404 not_found", async path => {
  const got = await stubApp().ask("GET", path);
  expect({ status: got.status, json: got.json }).toEqual({ status: 404, json: { code: "not_found" } });
});

test.each([
  ["DELETE", "/runs", "GET, HEAD, POST"],
  ["PUT", "/runs", "GET, HEAD, POST"],
  ["OPTIONS", "/runs", "GET, HEAD, POST"],
  ["POST", "/runs/r1", "GET, HEAD"],
  ["DELETE", "/runs/r1", "GET, HEAD"],
])("%s %s is answered 405 with Allow: %s", async (method, path, allow) => {
  const { ask, start } = stubApp();
  const got = await ask(method, path, method === "POST" ? '{"task":"echo"}' : undefined);
  expect({ status: got.status, json: got.json, allow: got.headers.get("allow") }).toEqual({
    status: 405,
    json: { code: "method_not_allowed" },
    allow,
  });
  expect(start).not.toHaveBeenCalled();
});

test("a failing history read is answered by its code, and any other exception as 500 internal alone", async () => {
  const failing = (error: Error): RunReader => ({
    list: () => ({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }),
    }),
    read: () => Promise.reject(error),
  });
  const repository = { holds: () => Promise.resolve(true) } as unknown as GitRepository;
  const unavailable = stubApp({ reader: failing(new QuasitError(codes.unavailable, secret)), repository });
  const broken = stubApp({ reader: failing(new Error(secret)), repository });
  const answers = await Promise.all([
    unavailable.ask("GET", "/runs"),
    unavailable.ask("GET", "/runs/r1"),
    unavailable.ask("GET", "/runs/r1/source/echo"),
    broken.ask("GET", "/runs"),
    broken.ask("GET", "/runs/r1"),
    broken.ask("GET", "/runs/r1/source/echo"),
  ]);
  expect(answers.map(({ status, text }) => [status, text])).toEqual([
    [503, JSON.stringify({ code: "unavailable" })],
    [503, JSON.stringify({ code: "unavailable" })],
    [503, JSON.stringify({ code: "unavailable" })],
    [500, JSON.stringify({ code: "internal" })],
    [500, JSON.stringify({ code: "internal" })],
    [500, JSON.stringify({ code: "internal" })],
  ]);
});

test("a catalog that cannot be read for the task check leaves the answer to the engine", async () => {
  const { ask, start } = stubApp({ tasks: () => Promise.reject(new Error(secret)) });
  const got = await ask(...post('{"task":"echo"}'));
  expect({ status: got.status, json: got.json }).toEqual({ status: 202, json: { runId: "r1" } });
  expect(start).toHaveBeenCalledWith("echo", {}, { origin: "request" });
});

/** Every run's ID starts with the commit it recorded, over a repository whose `holds` is the spy returned. */
function sourceApp() {
  const holds = vi.fn<(commit: string) => Promise<boolean>>(() => Promise.resolve(true));
  const reader = { read: (runId: string) => Promise.resolve({ commit: runId.slice(0, 1) }) } as unknown as RunReader;
  return { ...stubApp({ reader, repository: { holds } as unknown as GitRepository }), holds };
}

const loads = vi.mocked(taskSources);
const echo = [{ name: "task.yaml", text: "description: echo\n" }];
const sources = new Map([["echo", echo]]);
const read = async (ask: ReturnType<typeof stubApp>["ask"], runId: string) => {
  const { status, json } = await ask("GET", "/runs/" + runId + "/source/echo");
  return [status, json];
};

test("one load of a commit answers requests for it at once and after, and another commit loads again", async () => {
  loads.mockReset();
  const pending = Promise.withResolvers<typeof sources>();
  loads.mockReturnValueOnce(pending.promise).mockResolvedValue(sources);
  const { ask, holds } = sourceApp();
  const both = Promise.all([read(ask, "a1"), read(ask, "a2")]);
  // Both requests have been told the commit is held, and have asked for its load, before it completes.
  await vi.waitFor(() => {
    expect(holds).toHaveBeenCalledTimes(2);
  });
  await new Promise(resolve => setImmediate(resolve));
  pending.resolve(sources);
  const found = [200, { task: "echo", commit: "a", files: echo }];
  expect(await both).toEqual([found, found]);
  expect(await read(ask, "a3")).toEqual(found);
  expect(loads.mock.calls.map(([, , commit]) => commit)).toEqual(["a"]);
  expect(await read(ask, "b1")).toEqual([200, { task: "echo", commit: "b", files: echo }]);
  expect(await read(ask, "a1")).toEqual(found);
  expect(loads.mock.calls.map(([, , commit]) => commit)).toEqual(["a", "b", "a"]);
});

test("a load that rejects is not kept, so the next request for that commit loads it again", async () => {
  loads.mockReset();
  loads.mockRejectedValueOnce(new Error(secret)).mockResolvedValue(sources);
  const { ask } = sourceApp();
  expect(await read(ask, "a1")).toEqual([500, { code: "internal" }]);
  expect(await read(ask, "a1")).toEqual([200, { task: "echo", commit: "a", files: echo }]);
  expect(loads).toHaveBeenCalledTimes(2);
});

test("a commit the repository has lost is not_found although its load is kept", async () => {
  loads.mockReset();
  loads.mockResolvedValue(sources);
  const { ask, holds } = sourceApp();
  expect(await read(ask, "a1")).toEqual([200, { task: "echo", commit: "a", files: echo }]);
  holds.mockResolvedValue(false);
  expect(await read(ask, "a1")).toEqual([404, { code: "not_found" }]);
  expect(loads).toHaveBeenCalledTimes(1);
});
