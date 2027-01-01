import { AsyncLocalStorage } from "node:async_hooks";

import { expect, it, vi } from "vitest";

import type { HandedRequest } from "@quasit/connections";
import { mcpConnectionWith } from "@quasit/driver-mcp";

import { mcpFetch } from "../../src/http/fetch.js";
import { openMcp } from "../mcp-server.js";
import { secret, serve } from "../server.js";
import { answer, serveRaw } from "../support/raw-mcp.js";

// One connection for each origin, so that a call has to queue for the connection of another.
vi.mock(import("@quasit/connections"), async original => {
  const actual = await original();
  return { ...actual, waitingSender: () => actual.waitingSender(1), requestSender: () => actual.waitingSender(1) };
});

const signal = () => AbortSignal.timeout(5000);
const done = { content: [{ type: "text", text: "done" }] };
const inputSchema = { type: "object" };

type Seen = [HandedRequest, string | undefined, number];

/** A connection to a server with two pages of tools, whose host tells of each check and hand-over and refuses some. */
async function checking(refuses: (method: string, call: string | undefined, moment: string) => boolean) {
  const calls = new AsyncLocalStorage<string>();
  const checked: Seen[] = [];
  const handed: Seen[] = [];
  const server = await serveRaw([], ({ method, id, params }, response) => {
    if (method === "tools/list") {
      const isFirst = !(params && "cursor" in params);
      const tools = [{ name: isFirst ? "write" : "other", inputSchema }];
      answer(response, id, { tools, ...(isFirst && { nextCursor: "2" }) });
    } else if (method === "tools/call") {
      answer(response, id, done);
    }
    return method.startsWith("tools/");
  });
  const see = (seen: Seen[], request: HandedRequest) => {
    seen.push([request, calls.getStore(), server.methods.length]);
  };
  const driver = mcpConnectionWith(
    request => {
      see(handed, request);
      if (refuses(request.method, calls.getStore(), "hand-over")) {
        throw new Error("the host's own reason");
      }
    },
    async request => {
      see(checked, request);
      await new Promise(resolve => setTimeout(resolve, 20));
      if (refuses(request.method, calls.getStore(), "check")) {
        throw new Error("the host's own reason");
      }
    },
  );
  const { policy, close } = openMcp(server.url, undefined, driver);
  return { calls, checked, handed, methods: server.methods, policy, close };
}

const named = (seen: Seen[]) => seen.map(([{ method }, call]) => [method, call]);

it("waits for its host before each message, in the context of the call that sends it", async () => {
  const { calls, checked, handed, methods, policy, close } = await checking(() => false);
  // The second list waits for the handshake that the first one began.
  const [tools] = await Promise.all(["first", "second"].map(name => calls.run(name, () => policy.list(signal()))));
  await calls.run("call", async () => tools?.[0]?.execute({}, signal()));
  await close();
  const order = named(checked);
  expect(order.slice(0, 2)).toEqual([
    ["initialize", "first"],
    ["notifications/initialized", "first"],
  ]);
  expect(order.slice(2, -1).sort()).toEqual([
    ["tools/list", "first"],
    ["tools/list", "first"],
    ["tools/list", "second"],
    ["tools/list", "second"],
  ]);
  expect(order.at(-1)).toEqual(["tools/call", "call"]);
  expect(named(handed)).toEqual(order);
  // Each message has one object for both, which no other message has.
  expect(handed.every(([request], index) => request === checked[index]?.[0])).toBe(true);
  expect(new Set(checked.map(([request]) => request)).size).toBe(7);
  // Nothing was received of a message while its host decided.
  expect(checked.map(([, , received]) => received)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(methods).toEqual(order.map(([method]) => method));
});

it.each([
  ["initialize", "check"],
  ["initialize", "hand-over"],
  ["notifications/initialized", "check"],
  ["notifications/initialized", "hand-over"],
])(
  "begins a handshake of its own for a call that waited for one whose %s was refused in its %s",
  async (...refused) => {
    const { calls, checked, policy, close } = await checking(
      (method, call, moment) => call === "first" && method === refused[0] && moment === refused[1],
    );
    const list = (name: string) => calls.run(name, () => policy.list(signal()).catch((error: unknown) => error));
    const [first, ...others] = await Promise.all(["first", "second", "third"].map(list));
    await close();
    expect(first).toStrictEqual(new Error("the host's own reason"));
    expect(others).toEqual([expect.any(Array), expect.any(Array)]);
    // The third waits for the handshake that the second begins.
    expect(named(checked).filter(([method]) => method === "initialize")).toEqual([
      ["initialize", "first"],
      ["initialize", "second"],
    ]);
  },
);

it("refuses one of two calls at once and sends the other", async () => {
  const { calls, checked, handed, methods, policy, close } = await checking(
    (method, call) => method === "tools/call" && call === "refused",
  );
  const [tool] = await policy.list(signal());
  const before = checked.length;
  const shared = signal();
  const outcomes = await Promise.all(
    ["refused", "allowed"].map(name =>
      calls.run(name, async () => tool?.execute({}, shared).catch((error: unknown) => error)),
    ),
  );
  await close();
  expect(outcomes).toStrictEqual([new Error("Call failed for policy/write"), done]);
  expect(named(checked.slice(before))).toEqual([
    ["tools/call", "refused"],
    ["tools/call", "allowed"],
  ]);
  expect(named(handed.slice(before))).toEqual([["tools/call", "allowed"]]);
  expect(handed.at(-1)?.[0]).toBe(checked.at(-1)?.[0]);
  expect(methods.filter(method => method === "tools/call")).toHaveLength(1);
});

it.each(["check", "hand-over"])("writes no call that is stopped in its %s, nor a cancellation of it", async where => {
  const controller = new AbortController();
  const stop = (moment: string, { method }: HandedRequest) => {
    if (moment === where && method === "tools/call") {
      controller.abort(new Error("stopped"));
    }
  };
  const { methods, url } = await serveRaw([{ name: "write", inputSchema }], ({ id, method }, response) => {
    if (method === "tools/call") {
      answer(response, id, done);
    }
    return method === "tools/call";
  });
  const driver = mcpConnectionWith(
    request => {
      stop("hand-over", request);
    },
    request => {
      stop("check", request);
      return Promise.resolve();
    },
  );
  const { policy, close } = openMcp(url, undefined, driver);
  const [tool] = await policy.list(signal());
  await expect(tool?.execute({}, controller.signal)).rejects.toThrow("Call failed for policy/write");
  await new Promise(resolve => setTimeout(resolve, 50));
  await close();
  expect(methods).toEqual(["initialize", "notifications/initialized", "tools/list"]);
});

it("guards the end of a session by its HTTP method", async () => {
  const { received, origin } = await serve();
  const methods: string[] = [];
  const auth = { header: "X-Api-Key", secret };
  const { fetch, close } = mcpFetch(new URL(origin), auth, method => {
    methods.push(method);
    return { check: () => Promise.reject(new Error("refused")) };
  });
  await expect(fetch(origin, { method: "DELETE" })).rejects.toThrow("refused");
  await close();
  expect(methods).toEqual(["DELETE"]);
  expect(received).toEqual([]);
});
