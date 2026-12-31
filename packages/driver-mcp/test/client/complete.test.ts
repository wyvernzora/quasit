import type { ServerResponse } from "node:http";

import { expect, it } from "vitest";

import { openMcp } from "../mcp-server.js";
import { serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const done = { content: [{ type: "text", text: "done" }] };

/** The bytes of an answer to the request `id`, after which the server closes the connection. */
type Bytes = (id: number | undefined) => string;

const result = (id: number | undefined) => JSON.stringify({ jsonrpc: "2.0", id, result: done });
const event = (id: number | undefined) => `event: message\ndata: ${result(id)}\n\n`;
const chunk = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`;

/** Without a length or chunks, only the close of the connection ends the body. */
const unframed =
  (type: string, body: Bytes): Bytes =>
  id =>
    `HTTP/1.1 200 OK\r\nContent-Type: ${type}\r\n\r\n${body(id)}`;
const chunked = (type: string, body: Bytes): Bytes =>
  unframed(`${type}\r\nTransfer-Encoding: chunked`, id => chunk(body(id)));

const json = "application/json";
const stream = "text/event-stream";

async function calling(bytes: Bytes) {
  const { methods, url } = await serveRaw(
    [{ name: "write", inputSchema: { type: "object" } }],
    ({ method, id }, { socket }: ServerResponse) => {
      if (method === "tools/call") {
        socket?.end(bytes(id));
      }
      return method === "tools/call";
    },
  );
  const { policy, close } = openMcp(url);
  const [tool] = await policy.list(signal());
  const outcome = await tool?.execute({}, signal()).catch((error: unknown) => error);
  await close();
  expect(methods.filter(method => method === "tools/call")).toHaveLength(1);
  return outcome;
}

it.each([
  ["JSON that ends with the connection", unframed(json, result)],
  ["an event that ends with the connection", unframed(stream, event)],
  ["an event in chunks that break off after it", chunked(stream, event)],
  ["an event before one that is cut", unframed(stream, id => event(id) + "event: message\ndata: {")],
])("takes a whole result from %s", async (_, bytes) => {
  await expect(calling(bytes)).resolves.toEqual(done);
});

it.each([
  ["JSON cut by the end of the connection", unframed(json, id => result(id).slice(0, -1))],
  ["JSON in chunks that break off after it", chunked(json, result)],
  ["an event without the line that ends it", unframed(stream, id => event(id).slice(0, -1))],
  ["an event cut inside its data", unframed(stream, id => event(id).slice(0, -4))],
  ["a whole event for another request", unframed(stream, id => event((id ?? 0) + 100))],
])("fails a call answered with %s", async (_, bytes) => {
  await expect(calling(bytes)).resolves.toStrictEqual(new Error("Call failed for policy/write"));
});
