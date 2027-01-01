import type { ServerResponse } from "node:http";

import { expect, it, vi } from "vitest";

import type { HandedRequest } from "@quasit/connections";
import { mcpConnectionWith } from "@quasit/driver-mcp";

import { openMcp } from "../mcp-server.js";
import { answer, serveRaw, streamAnswer } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const done = { content: [{ type: "text", text: "done" }] };
const json = { "content-type": "application/json", "mcp-session-id": "raw" };
const stream = { "content-type": "text/event-stream", "mcp-session-id": "raw" };
const error = (id: unknown) => JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: "busy" } });
const long = "x".repeat(4194305);

type Respond = (response: ServerResponse, id: number | undefined) => unknown;

/** What the host of a connection is told of its one call, from a server that answers that with `respond`. */
async function told(respond: Respond) {
  const { url } = await serveRaw([{ name: "write", inputSchema: { type: "object" } }], ({ method, id }, response) => {
    if (method === "tools/call") {
      respond(response, id);
    }
    return method === "tools/call";
  });
  const notes: string[] = [];
  const note =
    (name: string) =>
    (request: HandedRequest): undefined => {
      if (request.method === "tools/call") {
        notes.push(name);
      }
    };
  const outcome = { answered: note("answered"), ended: note("ended") };
  const { policy } = openMcp(url, undefined, mcpConnectionWith(note("handed"), undefined, outcome));
  const [tool] = await policy.list(signal());
  await Promise.resolve(tool?.execute({}, signal())).then(
    () => notes.push("returned"),
    () => notes.push("failed"),
  );
  await vi.waitFor(() => {
    expect(notes).toContain("ended");
  }, 1000);
  return notes.filter(name => name !== "ended");
}

it.each<[string, Respond, string]>([
  [
    "a JSON result",
    (response, id) => {
      answer(response, id, done);
    },
    "returned",
  ],
  [
    "a result on a stream that stays open",
    (response, id) => {
      streamAnswer(response, id, done);
    },
    "returned",
  ],
  ["a protocol error", (response, id) => response.writeHead(200, json).end(error(id)), "failed"],
  ["a whole 500", response => response.writeHead(500).end("broken"), "failed"],
  ["a whole 421", response => response.writeHead(421, json).end(error(null)), "failed"],
  ["JSON that is too long", response => response.writeHead(200, json).end(long), "failed"],
])("tells its host of an answer that is %s before it says how the call ended", async (_, respond, how) => {
  expect(await told(respond)).toEqual(["handed", "answered", how]);
});

it.each<[string, Respond]>([
  ["no answer", response => response.socket?.destroy()],
  ["a 202", response => response.writeHead(202).end()],
  ["a redirect", response => response.writeHead(307, { location: "/mcp" }).end()],
  [
    "a part of a 500",
    response => response.writeHead(500, { "content-length": 9 }).write("bro", () => response.destroy()),
  ],
  ["a stream that ends without the result", response => response.writeHead(200, stream).end(": working\n\n")],
  ["a stream that is too long before the result", response => response.writeHead(200, stream).end(`: ${long}\n\n`)],
  [
    "the answer to another call",
    response => {
      answer(response, 999, done);
    },
  ],
])("tells its host of no answer when a call got %s", async (_, respond) => {
  expect(await told(respond)).toEqual(["handed", "failed"]);
});
