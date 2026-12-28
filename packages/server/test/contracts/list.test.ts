import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import {
  createEngine,
  type Engine,
  type HostTool,
  inMemoryCatalog,
  inMemoryRunStore,
  type JsonObject,
  QuasitError,
  runReader,
  type TaskCatalog,
  type TaskDriver,
  type ToolSource,
} from "@quasit/core";

import { apiApp } from "../../src/api/app.js";
import { contractLister } from "../../src/contracts/list.js";
import { heldResponse } from "../support/api-document.js";

const planted = "planted-source-error-91d0";
const schemas = { input: { type: "object" }, output: { type: "object" } };

afterEach(() => {
  vi.useRealTimers();
});

function tool(name: string): HostTool {
  return {
    contract: { name, description: name, input: { type: "object" }, output: { type: "object" } },
    execute: () => Promise.reject(new Error("Not to be called")),
  };
}

const source = (name: string, list: ToolSource["list"]): ToolSource => ({ name, list });
/** Hold `sources` as the server holds its connections, with nothing broken. */
const held = (sources: readonly ToolSource[]) => () => ({
  sources,
  broken: new Set<string>(),
  release: () => undefined,
});
const answering = (name: string, ...tools: string[]) => source(name, () => Promise.resolve(tools.map(tool)));

/** The API's app over a catalog without tasks and the sources given, with a log and an engine that are spies. */
function app(sources: readonly ToolSource[], ready = true, catalog: TaskCatalog = inMemoryCatalog([])) {
  const log = vi.fn();
  const start = vi.fn();
  const routes = {
    engine: { start } as unknown as Engine,
    tasks: catalog,
    reader: runReader(inMemoryRunStore(), () => true),
    notifier: { send: vi.fn(), watch: vi.fn() },
    log,
    track: () => undefined,
    maxBytes: () => 64,
    tokens: () => Promise.resolve([]),
    contracts: contractLister(catalog, [], held(sources)),
  };
  const served = apiApp(routes, () => ready);
  const ask = async (method: string, host = "127.0.0.1:8081") => {
    const headers = { host, "content-type": "application/json" };
    const response = await heldResponse(method, "/contracts", await served.request("/contracts", { method, headers }));
    const text = await response.text();
    return { status: response.status, allow: response.headers.get("allow"), text };
  };
  return { ask, log, start };
}

test("a source that fails and one that never answers are unreachable, and the request still answers", async () => {
  vi.useFakeTimers();
  const hanging = Promise.withResolvers<AbortSignal>();
  const sources = [
    answering("wiki", "wiki/search"),
    source("silent", signal => {
      hanging.resolve(signal);
      return new Promise(() => undefined);
    }),
    source("broken", () => Promise.reject(new Error(planted))),
  ];
  const { ask, log } = app(sources);
  const answer = ask("GET");
  const signal = await hanging.promise;
  // Literal times, so that a change of the deadline shows here.
  await vi.advanceTimersByTimeAsync(4_999);
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const got = await answer;
  expect(signal.aborted).toBe(true);
  expect(got.text).not.toContain(planted);
  expect(JSON.stringify(log.mock.calls)).not.toContain(planted);
  expect(got.status).toBe(200);
  expect(JSON.parse(got.text)).toEqual({
    tools: [{ name: "wiki/search", kind: "connection", driver: "host", description: "wiki/search", ...schemas }],
    unreachable: ["broken", "silent"],
    unusable: [],
  });
});

test("a source that answers from its abort listener at the deadline is still unreachable", async () => {
  vi.useFakeTimers();
  const late = source(
    "late",
    signal =>
      new Promise(resolve => {
        signal.addEventListener("abort", () => {
          resolve([tool("late/search")]);
        });
      }),
  );
  const answer = contractLister(inMemoryCatalog([]), [], held([late]))();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await answer).toEqual({ tools: [], unreachable: ["late"], unusable: [] });
});

test("an answered listing leaves no timer behind", async () => {
  vi.useFakeTimers();
  const list = contractLister(
    inMemoryCatalog([]),
    [],
    held([answering("wiki", "wiki/search"), answering("docs", "docs/a")]),
  );
  expect((await list()).unreachable).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

/** A tool of the source `svc` whose input schema is `input`. */
const svcTool = (name: string, input: JsonObject, schemaTier?: "foreign"): HostTool => ({
  contract: { name: "svc/" + name, description: name, input, output: { type: "object" } },
  ...(schemaTier && { schemaTier }),
  execute: () => Promise.resolve({}),
});

test("a run and the listing agree on which tools of one source the engine can use", async () => {
  const referring = { type: "object", $defs: { id: { type: "integer" } }, properties: { id: { $ref: "#/$defs/id" } } };
  const svc = source("svc", () =>
    Promise.resolve([
      svcTool("good", referring, "foreign"),
      svcTool("nope", { type: "nope" }, "foreign"),
      svcTool("urn", { type: "object", $schema: "urn:unsupported" }),
    ]),
  );
  const names = ["good", "nope", "urn"];
  const caller = (name: string) => ({
    revision: name,
    manifest: {
      name: "call-" + name,
      driver: "call",
      description: "Call " + name,
      input: { type: "object" },
      output: { type: "object" },
      tools: [{ alias: "t", target: "svc/" + name }],
    },
    artifact: { version: 1, payload: {} },
  });
  const driver: TaskDriver = {
    versions: [1],
    open: (_artifact, _contract, invocation) =>
      Promise.resolve({ run: () => invocation.call("t", {}), dispose: () => Promise.resolve() }),
    close: () => Promise.resolve(),
  };
  const catalog = inMemoryCatalog(names.map(caller));
  const engine = createEngine({ tasks: catalog, drivers: { call: driver }, sources: [svc], policy: () => true });
  onTestFinished(() => engine.close());
  const outcome = (name: string) =>
    engine.invoke("call-" + name, {}).then(
      () => "ran",
      (error: unknown) => (error instanceof QuasitError ? error.code : "thrown"),
    );
  const runs = await Promise.all(names.map(outcome));
  const listing = await contractLister(catalog, [], held([svc]))();
  expect(runs).toEqual(["ran", "unavailable", "unavailable"]);
  const listed = listing.tools.filter(({ kind }) => kind === "connection").map(({ name }) => name);
  expect({ listed, unusable: listing.unusable, unreachable: listing.unreachable }).toEqual({
    listed: ["svc/good"],
    unusable: ["svc/nope", "svc/urn"],
    unreachable: [],
  });
  expect(names.map(name => runs[names.indexOf(name)] === "ran")).toEqual(
    names.map(name => listed.includes("svc/" + name)),
  );
});

test.each([
  ["outside its namespace", ["policy/lookup", "other/lookup"]],
  ["under a name that is its namespace alone", ["policy/lookup", "policy/"]],
  ["twice under one name", ["policy/lookup", "policy/lookup"]],
])("a source that lists a tool %s is unreachable and none of its tools is listed", async (_, names) => {
  const { ask } = app([answering("policy", ...names), answering("wiki", "wiki/search")]);
  const got = JSON.parse((await ask("GET")).text) as { tools: { name: string }[]; unreachable: string[] };
  expect(got.tools.map(({ name }) => name)).toEqual(["wiki/search"]);
  expect(got.unreachable).toEqual(["policy"]);
});

test("listing calls no tool's execute, whether the server's own or a connection's", async () => {
  const own = { ...tool("kv/get"), execute: vi.fn(() => Promise.resolve({})) };
  const listed = { ...tool("wiki/search"), execute: vi.fn(() => Promise.resolve({})) };
  const list = contractLister(inMemoryCatalog([]), [own], held([source("wiki", () => Promise.resolve([listed]))]));
  expect((await list()).tools.map(({ name, kind }) => [name, kind])).toEqual([
    ["kv/get", "host"],
    ["wiki/search", "connection"],
  ]);
  expect([own.execute, listed.execute].map(execute => execute.mock.calls.length)).toEqual([0, 0]);
});

test.each(["POST", "PUT", "DELETE", "OPTIONS"])("%s /contracts is answered 405 with Allow: GET, HEAD", async method => {
  const { ask, start } = app([]);
  expect(await ask(method)).toEqual({
    status: 405,
    allow: "GET, HEAD",
    text: JSON.stringify({ code: "method_not_allowed" }),
  });
  expect(start).not.toHaveBeenCalled();
});

test("a foreign Host is refused with 403, and before start-up has completed every request with 503", async () => {
  const list = vi.fn(() => Promise.resolve([]));
  expect(await app([source("wiki", list)]).ask("GET", "evil.example")).toMatchObject({
    status: 403,
    text: JSON.stringify({ code: "forbidden" }),
  });
  expect(await app([source("wiki", list)], false).ask("GET")).toMatchObject({
    status: 503,
    text: JSON.stringify({ code: "unavailable" }),
  });
  expect(list).not.toHaveBeenCalled();
});

test("a catalog that cannot be read is answered by its code before any source is asked", async () => {
  const list = vi.fn(() => Promise.resolve([]));
  const catalog = { snapshot: () => Promise.reject(new Error(planted)) };
  expect(await app([source("wiki", list)], true, catalog).ask("GET")).toEqual({
    status: 500,
    allow: null,
    text: JSON.stringify({ code: "internal" }),
  });
  expect(list).not.toHaveBeenCalled();
});

test("an entry carries readOnly only for a tool that declared it, whether the server's own or a connection's", async () => {
  const reads = (name: string): HostTool => ({ ...tool(name), readOnly: true });
  const task = {
    revision: "r",
    manifest: { name: "note", driver: "typescript", description: "note", ...schemas },
    artifact: { version: 1, payload: {} },
  };
  const wiki = source("wiki", () => Promise.resolve([reads("wiki/search"), tool("wiki/edit")]));
  const own = [reads("kv/get"), tool("kv/set")];
  const { tools } = await contractLister(inMemoryCatalog([task]), own, held([wiki]))();
  // An entry that is not read-only has no readOnly at all, not readOnly: false.
  expect(tools.map(entry => [entry.name, entry.kind, Object.hasOwn(entry, "readOnly"), entry.readOnly])).toEqual([
    ["kv/get", "host", true, true],
    ["kv/set", "host", false, undefined],
    ["note", "task", false, undefined],
    ["wiki/edit", "connection", false, undefined],
    ["wiki/search", "connection", true, true],
  ]);
});
