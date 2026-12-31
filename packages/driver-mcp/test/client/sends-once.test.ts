import type { ServerResponse } from "node:http";

import { describe, expect, it } from "vitest";

import { connectMcp } from "../mcp-server.js";
import { answer, serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const inputSchema = { type: "object" };
const tools = [
  { name: "reads", inputSchema, annotations: { readOnlyHint: true } },
  { name: "writes", inputSchema },
];
const done = { content: [{ type: "text", text: "done" }] };

type Lose = (response: ServerResponse, id: number | undefined) => void;

/** Raw bytes, so a reply can stop at any of them. */
function closeAfter(response: ServerResponse, bytes: string) {
  const { socket } = response;
  socket?.write(bytes, () => socket.destroy());
}

const head = (type: string, length: number) =>
  `HTTP/1.1 200 OK\r\nContent-Type: ${type}\r\nContent-Length: ${String(length)}\r\nMcp-Session-Id: raw\r\n\r\n`;

/** Close the socket after the headers of a whole reply and `share` of its body. */
function closeWithin(share: number, type: string, frame: (message: string) => string): Lose {
  return (response, id) => {
    const body = frame(JSON.stringify({ jsonrpc: "2.0", id, result: done }));
    closeAfter(response, head(type, body.length) + body.slice(0, body.length * share));
  };
}

const json = (share: number) => closeWithin(share, "application/json", message => message);
const stream = (share: number) =>
  closeWithin(share, "text/event-stream", message => `id: 1\nevent: message\ndata: ${message}\n\n`);

const losses: [string, Lose][] = [
  ["closes before any byte of the response", response => response.destroy()],
  ["closes after the headers of a JSON response", json(0)],
  ["closes in the middle of a JSON response", json(0.5)],
  ["closes after the headers of an event stream", stream(0)],
  ["closes in the middle of an event", stream(0.5)],
  [
    "ends the event stream before the result",
    response => {
      // An event with an ID invites the client to resume the stream.
      const events = "retry: 0\nid: 1\ndata: \n\n";
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "raw" }).end(events);
    },
  ],
  ["no longer knows the session", response => response.writeHead(404).end()],
];

/** A server that takes every call, and loses the reply to one whose argument `reply` is "lost". */
async function losing(lose: Lose) {
  const calls: unknown[] = [];
  const server = await serveRaw(tools, (message, response) => {
    if (message.method !== "tools/call") {
      return false;
    }
    const { name, arguments: given } = message.params as { name: string; arguments: { reply: string } };
    calls.push([name, given.reply]);
    if (given.reply === "lost") {
      lose(response, message.id);
    } else {
      answer(response, message.id, done);
    }
    return true;
  });
  return { ...server, calls };
}

describe.each([
  ["reads", true],
  ["writes", undefined],
])("a call of the tool that %s", (name, readOnly) => {
  it.each(losses)("is sent once when the server %s", async (_, lose) => {
    const { calls, methods, url } = await losing(lose);
    const listed = await connectMcp(url).list(signal());
    const tool = listed.find(({ contract }) => contract.name === "policy/" + name);
    expect(tool?.readOnly).toBe(readOnly);
    const error = await tool?.execute({ reply: "lost" }, signal()).catch((caught: unknown) => caught);
    expect(calls).toEqual([[name, "lost"]]);
    expect(error).toStrictEqual(new Error("Call failed for policy/" + name));
    // The next call opens a new session, which must not carry the lost call along.
    await expect(tool?.execute({ reply: "sent" }, signal())).resolves.toEqual(done);
    expect(calls).toEqual([
      [name, "lost"],
      [name, "sent"],
    ]);
    expect(methods.filter(method => method === "initialize")).toHaveLength(2);
    expect(methods).not.toContain("GET");
  });
});
