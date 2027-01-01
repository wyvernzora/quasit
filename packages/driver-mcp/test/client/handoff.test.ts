import { AsyncLocalStorage } from "node:async_hooks";

import { expect, it, vi } from "vitest";

import { mcpConnectionWith } from "@quasit/driver-mcp";

import { openMcp } from "../mcp-server.js";
import { mcpFetch } from "../../src/http/fetch.js";
import { serve } from "../server.js";
import { answer, serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const done = { content: [{ type: "text", text: "done" }] };
const handshake = ["initialize", "notifications/initialized"];

/** A connection to a server with one tool, whose host refuses a message when `refuses` says so. */
async function handing(refuses: (method: string, call: string | undefined) => boolean, answers = true) {
  const calls = new AsyncLocalStorage<string>();
  const handed: [string, string | undefined][] = [];
  const tools = [{ name: "write", inputSchema: { type: "object" } }];
  const { methods, url } = await serveRaw(tools, ({ method, id }, response) => {
    if (method === "tools/call" && answers) {
      answer(response, id, done);
    }
    return method === "tools/call";
  });
  const driver = mcpConnectionWith(({ connection, method }) => {
    handed.push([`${connection} ${method}`, calls.getStore()]);
    if (refuses(method, calls.getStore())) {
      throw new Error("the host's own reason");
    }
  });
  const { policy, close } = openMcp(url, undefined, driver);
  const [tool] = await calls.run("listing", () => policy.list(signal()));
  const call = (name: string, given = signal()) => calls.run(name, async () => tool?.execute({}, given));
  return { calls, handed, methods, call, close };
}

it("hands each message to its host in the context of the call that sends it", async () => {
  const { handed, methods, call, close } = await handing(() => false);
  await expect(call("first")).resolves.toEqual(done);
  await close();
  expect(handed).toEqual([
    ["policy initialize", "listing"],
    ["policy notifications/initialized", "listing"],
    ["policy tools/list", "listing"],
    ["policy tools/call", "first"],
  ]);
  expect(methods).toEqual([...handshake, "tools/list", "tools/call"]);
});

it("sends a cancellation without asking its host, whoever cancels", async () => {
  // The host refuses all that the canceller would send.
  const { calls, handed, methods, call, close } = await handing((_, name) => name === "canceller", false);
  const controller = new AbortController();
  const calling = call("cancelled", controller.signal).catch((error: unknown) => error);
  await vi.waitFor(() => {
    expect(methods).toContain("tools/call");
  }, 4000);
  calls.run("canceller", () => {
    controller.abort();
  });
  await expect(calling).resolves.toStrictEqual(new Error("Call failed for policy/write"));
  await vi.waitFor(() => {
    expect(methods).toContain("notifications/cancelled");
  }, 4000);
  await close();
  expect(handed.at(-1)).toEqual(["policy tools/call", "cancelled"]);
  expect(methods.slice(-2)).toEqual(["tools/call", "notifications/cancelled"]);
});

it("sends no message that the host refuses, and opens another session for the next call", async () => {
  const { methods, call, close } = await handing((method, name) => method === "tools/call" && name === "refused");
  const refusal = await call("refused").catch((error: unknown) => error);
  expect(refusal).toStrictEqual(new Error("Call failed for policy/write"));
  await expect(call("next")).resolves.toEqual(done);
  await close();
  expect(methods).toEqual([...handshake, "tools/list", ...handshake, "tools/call"]);
});

it("fails a call whose handshake the host refuses", async () => {
  await expect(handing(method => method === "initialize")).rejects.toThrow("the host's own reason");
});

it("forgets a request that the host refuses", async () => {
  const { received, origin } = await serve();
  const { fetch, pending, close } = mcpFetch(new URL(origin), undefined, () => {
    throw new Error("refused");
  });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call" });
  await expect(fetch(origin, { method: "POST", body })).rejects.toThrow("refused");
  expect(pending()).toBe(0);
  await close();
  expect(received).toEqual([]);
});
