import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { expect, it } from "vitest";

import { connectMcp } from "./mcp-server.js";
import { answer, serveRaw, streamAnswer } from "./support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const object = { type: "object" };
const pong = { content: [{ type: "text", text: "pong" }] };

it.each(["tools/list", "tools/call"])(
  "ends the response to %s once its result arrives, though the server holds it open",
  async method => {
    const closed = Promise.withResolvers<string>();
    const ping = { name: "ping", inputSchema: object };
    const server = await serveRaw([ping], (message, response) => {
      if (message.method !== method) {
        return false;
      }
      response.on("close", () => {
        closed.resolve("closed");
      });
      streamAnswer(response, message.id, method === "tools/list" ? { tools: [ping] } : pong);
      return true;
    });
    const [tool] = await connectMcp(server.url).list(signal());
    if (method === "tools/call") {
      await expect(tool?.execute({}, signal())).resolves.toEqual(pong);
    }
    expect(await Promise.race([closed.promise, delay(2000).then(() => "open")])).toBe("closed");
  },
);

const failures: [string, (response: ServerResponse, id: number | undefined) => void][] = [
  [
    "an HTTP 500",
    response => {
      response.writeHead(500).end();
    },
  ],
  [
    "an oversized result",
    (response, id) => {
      streamAnswer(response, id, text("a".repeat(5 * 1024 * 1024)));
    },
  ],
  [
    "an oversized JSON result",
    (response, id) => {
      answer(response, id, text("a".repeat(5 * 1024 * 1024)));
    },
  ],
];

function text(value: string) {
  return { content: [{ type: "text", text: value }] };
}

it.each(failures)("%s on one call lets another call on the same session finish", async (_, fail) => {
  const started = Promise.withResolvers<boolean>();
  const release = Promise.withResolvers<boolean>();
  const tools = [
    { name: "slow", inputSchema: object },
    { name: "fail", inputSchema: object },
  ];
  const server = await serveRaw(tools, (message, response) => {
    if (message.method !== "tools/call") {
      return false;
    }
    if (message.params?.name === "fail") {
      fail(response, message.id);
    } else {
      started.resolve(true);
      void release.promise.then(() => {
        answer(response, message.id, text("done"));
      });
    }
    return true;
  });
  const source = connectMcp(server.url);
  const [slow, failing] = await source.list(signal());
  const running = slow?.execute({}, signal());
  await started.promise;
  await expect(failing?.execute({}, signal())).rejects.toThrow("Call failed for policy/fail");
  release.resolve(true);
  await expect(running).resolves.toEqual(text("done"));
  expect(server.methods.filter(method => method === "initialize")).toHaveLength(1);
  await expect(source.list(signal())).resolves.toHaveLength(2);
  expect(server.methods.filter(method => method === "initialize")).toHaveLength(2);
});
