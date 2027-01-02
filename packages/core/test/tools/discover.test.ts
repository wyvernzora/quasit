import { afterEach, expect, it, vi } from "vitest";

import {
  codes,
  type HostTool,
  type Invocation,
  type JsonObject,
  type TaskRevision,
  type ToolSource,
} from "@quasit/core";

import { attempt, ending, outline } from "../support/journal.js";
import { limited } from "../support/journal-world.js";
import { callsOf, positionsWith } from "../support/recording/observations.js";
import { task } from "../support/test-run.js";

afterEach(() => {
  vi.useRealTimers();
});

const schema = { type: "object" };
const secret = "https://user:hunter2@tickets.example";
const unbound = ["0 open 0", "1 close 0 failed"];

function host(name: string, extra: Partial<HostTool> = {}): HostTool {
  return { contract: { name, description: name, input: schema, output: schema }, execute: echo, ...extra };
}

function echo(input: JsonObject) {
  return Promise.resolve({ echoed: input });
}

function source(name: string, list: ToolSource["list"]) {
  return { name, list: vi.fn(list) };
}

type Handler = (name: string, invocation: Invocation) => Promise<JsonObject>;

const inert: Handler = () => Promise.resolve({});

/** Start an evaluation of the first of these tasks, each of which `run` runs, told its name. */
function start(revisions: TaskRevision[], sources: ToolSource[], run = inert, signal?: AbortSignal) {
  const names = revisions.map(({ manifest }) => manifest.name);
  const handlers = Object.fromEntries(names.map(name => [name, (handle: Invocation) => run(name, handle)]));
  const world = { revisions, handlers, tools: [host("storage/write")], sources };
  return attempt(world, [], { task: names[0] ?? "", ...(signal && { signal }) });
}

/** The same to the end of all of it. */
async function evaluate(...args: Parameters<typeof start>) {
  const { result, settled, journal, opened } = start(...args);
  const ended = await ending(result);
  await settled;
  return { ended, opened, records: journal.records };
}

/** All that an error says, for a test that looks for a text in it. */
const wordsOf = (error: unknown) => {
  const { message, cause } = error as Error;
  return [message, String(cause), JSON.stringify(error)].join();
};

const search = { alias: "search", target: "tickets-api/search" };
const nested = [
  limited(task("root", [{ alias: "child", target: "child" }]), { maxToolCalls: 2 }),
  task("child", [search]),
];

it("asks a needed source once per run and binds its tool for a nested task", async () => {
  const tickets = source("tickets-api", () => Promise.resolve([host("tickets-api/search")]));
  for (let run = 1; run <= 2; run++) {
    const { ended } = await evaluate(nested, [tickets], (name, { call }) =>
      name === "root" ? call("child", {}) : call("search", { id: 7 }),
    );
    expect(ended).toEqual({ echoed: { id: 7 } });
    expect(tickets.list).toHaveBeenCalledTimes(run);
  }
  expect(tickets.list.mock.calls[0]?.[0]).toBeInstanceOf(AbortSignal);
});

it("records a failing source as an unavailable run without its error text", async () => {
  const broken = source("tickets-api", () => Promise.reject(new Error(secret)));
  const idle = source("policy", () => Promise.resolve([]));
  const { ended, opened, records } = await evaluate(nested, [broken, idle]);
  expect(ended).toMatchObject({ code: codes.unavailable });
  expect(wordsOf(ended)).not.toContain("hunter2");
  expect(positionsWith(records, "hunter2")).toEqual([]);
  expect(callsOf(records)).toMatchObject([
    {
      issue: { body: { name: "root" } },
      answer: { body: { status: "failed", error: codes.unavailable, message: "Task failed: root" } },
    },
  ]);
  expect(broken.list).toHaveBeenCalledOnce();
  expect(idle.list).not.toHaveBeenCalled();
  expect(opened).toEqual([]);
});

it("never asks a source that the root's graph does not name", async () => {
  const broken = source("tickets-api", () => Promise.reject(new Error(secret)));
  const revisions = [task("plain", [{ alias: "write", target: "storage/write" }]), ...nested];
  const { ended } = await evaluate(revisions, [broken], (_, { call }) => call("write", { ok: true }));
  expect(ended).toEqual({ echoed: { ok: true } });
  expect(broken.list).not.toHaveBeenCalled();
});

it.each([
  ["outside its namespace", [host("tickets-api/search"), host("policy/read")]],
  ["not a list", { tools: [] }],
])("fails the run when a listed tool is %s", async (_, listed) => {
  const tickets = source("tickets-api", () => Promise.resolve(listed as readonly HostTool[]));
  const { ended, opened, records } = await evaluate(nested, [tickets]);
  expect(ended).toMatchObject({ code: codes.unavailable });
  expect(opened).toEqual([]);
  expect(outline(records)).toEqual(unbound);
});

it("ends a run whose source never settles at its deadline", async () => {
  vi.useFakeTimers();
  const asked = Promise.withResolvers<AbortSignal>();
  const stuck = source("tickets-api", signal => {
    asked.resolve(signal);
    return new Promise(() => undefined);
  });
  const { result, settled, journal } = start([limited(task("child", [search]), { timeoutMs: 50 })], [stuck]);
  const signal = await asked.promise;
  await vi.advanceTimersByTimeAsync(50);
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  expect(signal.aborted).toBe(true);
  await settled;
  expect(callsOf(journal.records)).toMatchObject([{ answer: { body: { status: "failed", error: codes.timeout } } }]);
});

it("aborts the signal passed to a pending source when the run is cancelled", async () => {
  const asked = Promise.withResolvers<AbortSignal>();
  const stuck = source("tickets-api", signal => {
    asked.resolve(signal);
    return new Promise(() => undefined);
  });
  const controller = new AbortController();
  const { result, settled, journal } = start(nested, [stuck], inert, controller.signal);
  const signal = await asked.promise;
  expect(signal.aborted).toBe(false);
  controller.abort(secret);
  const error = await ending(result);
  expect(error).toMatchObject({ code: codes.cancelled });
  expect(wordsOf(error)).not.toContain("hunter2");
  expect(signal.aborted).toBe(true);
  await settled;
  // A run that is cut off has no outcome.
  expect(outline(journal.records)).toEqual(["0 open 0"]);
});

it.each([
  ["a name of two segments", ["tickets/api"]],
  ["a duplicate name", ["tickets-api", "tickets-api"]],
  ["a static tool in its namespace", ["storage"]],
])("fails a run with a source of %s as invalid, asks none and opens no task", async (_, names) => {
  const sources = names.map(name => source(name, () => Promise.resolve([])));
  const { ended, opened } = await evaluate([task("child")], sources);
  expect(ended).toMatchObject({ code: codes.invalid });
  expect(sources.flatMap(({ list }) => list.mock.calls)).toEqual([]);
  expect(opened).toEqual([]);
});

it("terminates on a cyclic graph that names a source and reports the cycle", async () => {
  const tickets = source("tickets-api", () => Promise.resolve([host("tickets-api/search")]));
  const loop = [task("a", [{ alias: "b", target: "b" }, search]), task("b", [{ alias: "a", target: "a" }])];
  const { ended, opened } = await evaluate(loop, [tickets]);
  expect(ended).toMatchObject({ code: codes.invalid });
  expect(tickets.list).toHaveBeenCalledOnce();
  expect(opened).toEqual([]);
});

it("fails the run as unavailable when a listed contract does not compile", async () => {
  const listed = [
    {
      contract: {
        name: "tickets-api/search",
        description: "Search",
        input: { ...schema, bogus: true },
        output: schema,
      },
      schemaTier: "foreign",
      execute: echo,
    },
  ] as unknown as HostTool[];
  const tickets = source("tickets-api", () => Promise.resolve(listed));
  const { ended, opened, records } = await evaluate(nested, [tickets]);
  expect(ended).toMatchObject({ code: codes.unavailable });
  expect(wordsOf(ended)).not.toContain("bogus");
  expect(positionsWith(records, "bogus")).toEqual([]);
  expect(callsOf(records)).toMatchObject([{ answer: { body: { status: "failed", error: codes.unavailable } } }]);
  expect(opened).toEqual([]);
});

it("compiles only the listed tools that the run binds", async () => {
  const broken = { name: "tickets-api/broken", description: "Broken", input: { bogus: true }, output: schema };
  const listed = [host("tickets-api/search"), { contract: broken, schemaTier: "foreign" as const, execute: echo }];
  const tickets = source("tickets-api", () => Promise.resolve(listed));
  const call: Handler = (_, { call }) => call("search", { id: 7 });
  expect((await evaluate([task("child", [search])], [tickets], call)).ended).toEqual({ echoed: { id: 7 } });
});

it("records a host tool's own driver, and host for a tool without one", async () => {
  const tickets = source("tickets-api", () => Promise.resolve([host("tickets-api/search", { driver: "mcp" })]));
  const root = task("root", [search, { alias: "write", target: "storage/write" }]);
  const { records } = await evaluate([root], [tickets], async (_, { call }) => {
    await call("search", {});
    return call("write", {});
  });
  expect(callsOf(records).map(({ issue }) => issue.body)).toMatchObject([
    { name: "root", driver: "fake" },
    { name: "tickets-api/search", driver: "mcp" },
    { name: "storage/write", driver: "host" },
  ]);
});

it("tells a driver which of its tools ask a person, by true alone, and records nothing of it", async () => {
  const claims = { "t/asks": true, "t/claims": "yes", "t/silent": undefined };
  const tools = Object.entries(claims).map(([name, asksPerson]) => host(name, { asksPerson } as Partial<HostTool>));
  const offered: Invocation["tools"][number][] = [];
  const root = async (invocation: Invocation) => {
    offered.push(...invocation.tools);
    return invocation.call("asks", {});
  };
  const aliases = ["asks", "claims", "silent"].map(alias => ({ alias, target: "t/" + alias }));
  const revisions = [task("root", [...aliases, { alias: "child", target: "child" }]), task("child")];
  const { result, journal } = attempt({ revisions, handlers: { root }, tools });
  await result;
  expect(offered.map(tool => [tool.name, "asksPerson" in tool && tool.asksPerson])).toEqual([
    ["asks", true],
    ["claims", false],
    ["silent", false],
    ["child", false],
  ]);
  expect(positionsWith(journal.records, "asksPerson")).toEqual([]);
});
