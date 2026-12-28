import { once } from "node:events";
import type { ServerResponse } from "node:http";

import { expect, it } from "vitest";

import { connectMcp } from "../mcp-server.js";
import { answer, serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const object = { type: "object" };
const text = (value: string) => ({ content: [{ type: "text", text: value }] });
const sse = { "content-type": "text/event-stream", "mcp-session-id": "raw" };
const json = { "content-type": "application/json", "mcp-session-id": "raw" };

/** How a call settles, or "deadline" if its generous caller signal aborts first. */
async function settled(call: Promise<unknown> | undefined, caller: AbortSignal) {
  const deadline = once(caller, "abort").then(() => "deadline");
  return Promise.race([
    call?.then(
      () => "resolved",
      () => "rejected",
    ),
    deadline,
  ]);
}

const endings: [string, (response: ServerResponse) => void][] = [
  [
    "destroyed after a comment",
    response => {
      response.writeHead(200, sse).write(": working\n\n", () => response.destroy());
    },
  ],
  [
    "ended without a result",
    response => {
      response.writeHead(200, sse).end(": working\n\n");
    },
  ],
  [
    "ended after a priming event",
    response => {
      response.writeHead(200, sse).end("retry: 10\nid: abc\ndata: \n\n");
    },
  ],
  [
    "ended after a priming event asking for a long retry delay",
    response => {
      response.writeHead(200, sse).end("retry: 600000\nid: abc\ndata: \n\n");
    },
  ],
  [
    "answered with 202 and no body",
    response => {
      response.writeHead(202).end();
    },
  ],
  [
    "answered with 202 and a body held open",
    response => {
      response.writeHead(202).write("x");
    },
  ],
  [
    "answered with JSON holding only a notification",
    response => {
      const note = { jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "x" } };
      response.writeHead(200, json).end(JSON.stringify(note));
    },
  ],
  [
    "answered with JSON for another request",
    response => {
      answer(response, 999, text("elsewhere"));
    },
  ],
  [
    "answered with an empty JSON batch",
    response => {
      response.writeHead(200, json).end("[]");
    },
  ],
];

it.each(endings)("fails a call whose response is %s at once and connects again", { timeout: 10000 }, async (_, end) => {
  const started = Promise.withResolvers<boolean>();
  const release = Promise.withResolvers<boolean>();
  const tools = [
    { name: "slow", inputSchema: object },
    { name: "cut", inputSchema: object },
  ];
  let cutId: number | undefined;
  const server = await serveRaw(tools, (message, response, request) => {
    // A resumed stream would carry the result, so a client that resumed would see the call succeed.
    if (request.method === "GET" && request.headers["last-event-id"]) {
      const event = JSON.stringify({ jsonrpc: "2.0", id: cutId, result: text("resumed") });
      response.writeHead(200, sse).write(`id: abd\ndata: ${event}\n\n`);
      return true;
    }
    if (message.method !== "tools/call") {
      return false;
    }
    if (message.params?.name === "cut") {
      cutId = message.id;
      end(response);
    } else {
      started.resolve(true);
      void release.promise.then(() => {
        answer(response, message.id, text("done"));
      });
    }
    return true;
  });
  const source = connectMcp(server.url);
  const [slow, cut] = await source.list(signal());
  const running = slow?.execute({}, signal());
  await started.promise;
  const caller = AbortSignal.timeout(4000);
  expect(await settled(cut?.execute({}, caller), caller)).toBe("rejected");
  expect(server.methods).not.toContain("GET");
  release.resolve(true);
  await expect(running).resolves.toEqual(text("done"));
  await expect(source.list(signal())).resolves.toHaveLength(2);
  expect(server.methods.filter(method => method === "initialize")).toHaveLength(2);
});

const pong = text("pong");

const usable: [string, (response: ServerResponse, id: number | undefined) => void, boolean][] = [
  [
    "a stream that delivers its result and then ends",
    (response, id) => {
      const event = JSON.stringify({ jsonrpc: "2.0", id, result: pong });
      response.writeHead(200, sse).end(`event: message\ndata: ${event}\n\n`);
    },
    true,
  ],
  [
    "a JSON result",
    (response, id) => {
      answer(response, id, pong);
    },
    true,
  ],
  [
    "a server error with the code the connection uses for a lost result",
    (response, id) => {
      response
        .writeHead(200, json)
        .end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32099, message: "busy" } }));
    },
    false,
  ],
  [
    "a server error with another code",
    (response, id) => {
      response
        .writeHead(200, json)
        .end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: "busy" } }));
    },
    false,
  ],
];

it.each(usable)("keeps the session after %s", async (_, reply, succeeds) => {
  const server = await serveRaw([{ name: "ping", inputSchema: object }], (message, response) => {
    if (message.method !== "tools/call") {
      return false;
    }
    reply(response, message.id);
    return true;
  });
  const source = connectMcp(server.url);
  const [ping] = await source.list(signal());
  for (const attempt of [1, 2]) {
    const call = ping?.execute({}, signal());
    if (succeeds) {
      await expect(call, String(attempt)).resolves.toEqual(pong);
    } else {
      await expect(call, String(attempt)).rejects.toThrow("Call failed for policy/ping");
    }
  }
  await expect(source.list(signal())).resolves.toHaveLength(1);
  expect(server.methods.filter(method => method === "initialize")).toHaveLength(1);
});
