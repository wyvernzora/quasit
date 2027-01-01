import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { json } from "node:stream/consumers";

import { onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";

/**
 * What a request is answered with: a whole answer, an error, or an answer that breaks off, never goes on, or has an
 * error and is left open.
 */
export type Reply = Whole | { status: number; type: string; begins?: string } | "breaks" | "stays open" | "errs";

interface Call {
  call: string;
  input: JsonObject;
}

type Whole = Call | { calls: readonly Call[] } | { says: string };

/** The model that the tasks of these tests ask, and what each of its whole answers says that it used. */
export const model = "anthropic/claude-haiku-4-5";
export const tokens = 15;

const partial = "sentinel-partial-answer";

export const modelKey = "fake-model-key";

const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

const begin = event("message_start", {
  message: {
    ...{ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-4-5", content: [], stop_reason: null },
    usage: { input_tokens: 10, output_tokens: 1 },
  },
});

/** The blocks of an answer, what is in each, and why the answer ends after them. */
function blocksOf(reply: Whole, nth: number) {
  if ("says" in reply) {
    const text = { block: { type: "text", text: "" }, delta: { type: "text_delta", text: reply.says } };
    return { blocks: [text], stop_reason: "end_turn" };
  }
  const calls = "calls" in reply ? reply.calls : [reply];
  const blocks = calls.map(({ call, input }, index) => ({
    block: {
      type: "tool_use",
      id: `toolu_${String(nth)}${index > 0 ? `_${String(index)}` : ""}`,
      name: call,
      input: {},
    },
    delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
  }));
  return { blocks, stop_reason: "tool_use" };
}

function whole(reply: Whole, nth: number) {
  const { blocks, stop_reason } = blocksOf(reply, nth);
  return [
    begin,
    ...blocks.flatMap(({ block, delta }, index) => [
      event("content_block_start", { index, content_block: block }),
      event("content_block_delta", { index, delta }),
      event("content_block_stop", { index }),
    ]),
    event("message_delta", { delta: { stop_reason }, usage: { output_tokens: 5 } }),
    event("message_stop", {}),
  ].join("");
}

const cutOff = [
  begin,
  event("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
  event("content_block_delta", { index: 0, delta: { type: "text_delta", text: partial } }),
].join("");

const overloaded = event("error", { error: { type: "overloaded_error", message: "sentinel-provider-text" } });

function answer(response: ServerResponse, reply: Reply, nth: number) {
  if (typeof reply === "object" && "status" in reply) {
    const error = { type: reply.type, message: `${reply.begins ?? ""} sentinel-provider-text` };
    response.writeHead(reply.status, { "content-type": "application/json" });
    response.end(JSON.stringify({ type: "error", error }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  if (typeof reply === "object") {
    response.end(whole(reply, nth));
    return;
  }
  response.write(reply === "errs" ? begin + overloaded : cutOff, () => {
    if (reply === "breaks") {
      response.destroy();
    }
  });
}

/**
 * A provider of models on loopback, in this process, so that what reached it outlives a server that is killed. It
 * answers each request with the next of the replies, and has none for more.
 */
export async function modelServer(...replies: Reply[]) {
  /** The body of each request, in order. */
  const received: { messages: object[] }[] = [];
  /** How many connections there were at each request. */
  const connections: number[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    connections.push(sockets.size);
    void (async () => {
      received.push((await json(request)) as { messages: object[] });
      answer(response, replies[received.length - 1] ?? { status: 400, type: "none_left" }, received.length);
    })();
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    received,
    connections,
    disconnect: () => {
      server.closeAllConnections();
    },
  };
}

/** What nothing may keep or log: the key, what an answer held that broke off, and what the provider said of an error. */
export const sentinels = [modelKey, partial, "sentinel-provider-text"];
