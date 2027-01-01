import { afterEach, expect, it, vi } from "vitest";

import { connectMcp, openMcp, serveMcp, text, type McpTool } from "../mcp-server.js";
import { serveRaw, type RawMessage } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const object = { type: "object" } as const;

afterEach(() => {
  vi.useRealTimers();
});

function gated() {
  const started = Promise.withResolvers<boolean>();
  const release = Promise.withResolvers<boolean>();
  const cancelled = Promise.withResolvers<boolean>();
  const tool: McpTool = {
    definition: { name: "slow", inputSchema: object },
    call: async (_, context) => {
      context.mcpReq.signal.addEventListener("abort", () => {
        cancelled.resolve(true);
      });
      started.resolve(true);
      await Promise.race([release.promise, cancelled.promise]);
      return text("done");
    },
  };
  return { tool, started, release, cancelled };
}

async function first(url: string) {
  const [tool] = await connectMcp(url).list(signal());
  if (!tool) {
    throw new Error("Expected a tool");
  }
  return tool;
}

it("ends a slow call promptly when its signal aborts and the server sees the cancellation and disconnect", async () => {
  const slow = gated();
  const { disconnected, url } = await serveMcp([slow.tool]);
  const tool = await first(url);
  const controller = new AbortController();
  const running = tool.execute({}, controller.signal);
  await slow.started.promise;
  const aborted = Date.now();
  controller.abort();
  await expect(running).rejects.toThrow("Call failed for policy/slow");
  expect(Date.now() - aborted).toBeLessThan(1000);
  await expect(slow.cancelled.promise).resolves.toBe(true);
  await expect(disconnected).resolves.toBe(true);
});

it("tells the server once of a listing that its signal ends", async () => {
  const { methods, received, url } = await serveRaw([], ({ method }) => method === "tools/list");
  const { policy, close } = openMcp(url);
  const controller = new AbortController();
  const listing = policy.list(controller.signal).catch((error: unknown) => error);
  await vi.waitFor(() => {
    expect(methods).toContain("tools/list");
  }, 4000);
  controller.abort();
  await expect(listing).resolves.toBeInstanceOf(Error);
  await vi.waitFor(() => {
    expect(methods).toContain("notifications/cancelled");
  }, 4000);
  await close();
  expect(methods.slice(-2)).toEqual(["tools/list", "notifications/cancelled"]);
  const [list, cancellation] = received.slice(-2).map(({ body }) => JSON.parse(body) as RawMessage);
  expect(cancellation?.params?.requestId).toBe(list?.id);
});

/** A connection to a server that takes every call and answers none, but breaks the reply to `lost` off. */
async function holdingCalls() {
  const tools = ["held", "lost"].map(name => ({ name, inputSchema: object }));
  const { methods, url } = await serveRaw(tools, ({ method, params }, response) => {
    if (params?.name === "lost") {
      response.destroy();
    }
    return method === "tools/call";
  });
  const { policy, close } = openMcp(url);
  const [held, lost] = await policy.list(signal());
  const controller = new AbortController();
  const hold = async () => {
    const call = held?.execute({}, controller.signal).catch((error: unknown) => error);
    await vi.waitFor(() => {
      expect(methods).toContain("tools/call");
    }, 4000);
    return { call };
  };
  return { methods, close, lost, controller, hold };
}

it.each([
  ["right after the abort", false],
  ["by an earlier listener of the abort", true],
])("tells the server of an aborted call though its session is closed %s", async (_, isClosedFirst) => {
  const { methods, close, controller, hold } = await holdingCalls();
  let closing: Promise<void> | undefined;
  controller.signal.addEventListener("abort", () => {
    closing = isClosedFirst ? close() : undefined;
  });
  const { call } = await hold();
  controller.abort();
  await (closing ?? close());
  expect(methods.slice(-2)).toEqual(["tools/call", "notifications/cancelled"]);
  await expect(call).resolves.toBeInstanceOf(Error);
});

it("tells the server of an aborted call that was the last of a retired session", async () => {
  const { methods, close, lost, controller, hold } = await holdingCalls();
  const { call } = await hold();
  await expect(lost?.execute({}, signal())).rejects.toThrow("Call failed for policy/lost");
  controller.abort();
  await expect(call).resolves.toBeInstanceOf(Error);
  await close();
  expect(methods.slice(-3)).toEqual(["tools/call", "tools/call", "notifications/cancelled"]);
});

it("does not cut short a call that outlasts the SDK's default request timeout", async () => {
  const slow = gated();
  const { url } = await serveMcp([slow.tool]);
  const tool = await first(url);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const running = tool.execute({}, new AbortController().signal);
  await slow.started.promise;
  await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
  slow.release.resolve(true);
  await expect(running).resolves.toMatchObject({ content: [{ text: "done" }] });
});

it("reconnects after the server forgets the session", async () => {
  const { sessions, url } = await serveMcp([
    { definition: { name: "ping", inputSchema: object }, call: () => text("pong") },
  ]);
  const source = connectMcp(url);
  await source.list(signal());
  sessions.clear();
  await expect(source.list(signal())).rejects.toThrow();
  const [tool] = await source.list(signal());
  await expect(tool?.execute({}, signal())).resolves.toMatchObject({ content: [{ text: "pong" }] });
});

it("reconnects after the server stops and starts again", async () => {
  const ping: McpTool = { definition: { name: "ping", inputSchema: object }, call: () => text("pong") };
  const before = await serveMcp([ping]);
  const source = connectMcp(before.url);
  const [stale] = await source.list(signal());
  await before.stop();
  await expect(stale?.execute({}, signal())).rejects.toThrow("Call failed for policy/ping");
  await serveMcp([ping], { port: before.port });
  await expect(stale?.execute({}, signal())).resolves.toMatchObject({ content: [{ text: "pong" }] });
  await expect(source.list(signal())).resolves.toHaveLength(1);
});

it("fails a result over the size cap promptly and serves the next call", async () => {
  const huge = "a".repeat(5 * 1024 * 1024);
  const tools: McpTool[] = [
    { definition: { name: "huge", inputSchema: object }, call: () => text(huge) },
    { definition: { name: "ping", inputSchema: object }, call: () => text("pong") },
  ];
  const { url } = await serveMcp(tools);
  const [big, ping] = await connectMcp(url).list(signal());
  const begun = Date.now();
  await expect(big?.execute({}, signal())).rejects.toThrow("Call failed for policy/huge");
  expect(Date.now() - begun).toBeLessThan(2000);
  await expect(ping?.execute({}, signal())).resolves.toMatchObject({ content: [{ text: "pong" }] });
});
