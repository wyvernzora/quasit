import { setImmediate } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { requestTool, serve } from "../support/server.js";

const signal = () => AbortSignal.timeout(5000);
const saved = '{"id":7,"open":true}';
const head = `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${String(saved.length)}\r\n\r\n`;

/** A server that takes every request, and closes the socket of one for /lost once `sent` is written. */
async function losing(sent: string) {
  const connections = { opened: 0, openedWhenLost: 0 };
  const { server, received, origin } = await serve((request, response) => {
    if (request.url === "/lost") {
      connections.openedWhenLost = connections.opened;
      // Raw bytes, so a reply can stop at any of them.
      request.socket.write(sent, () => request.socket.destroy());
    } else {
      response.writeHead(200, { "content-type": "application/json" }).end(saved);
    }
  });
  server.on("connection", () => connections.opened++);
  return { received, connections, tool: await requestTool(origin) };
}

describe.each([
  ["GET", {}],
  ["POST", { body: { title: "Where is my parcel?" } }],
])("a %s", (method, content) => {
  it.each([
    ["before any byte of the response", "", "Request failed for tickets-api/request"],
    ["after the response headers", head, "Response failed for tickets-api/request"],
    ["in the middle of the response body", head + saved.slice(0, 9), "Response failed for tickets-api/request"],
  ])("is sent once when the server closes %s", async (_, sent, problem) => {
    const { received, connections, tool } = await losing(sent);
    const call = (path: string) => tool.execute({ method, path, ...content }, signal());
    const answered = { status: 200, json: { id: 7, open: true } };
    await expect(call("/before")).resolves.toEqual(answered);
    // Node's fetch frees a connection for the next request in an immediate of its own, set before this one.
    await setImmediate();
    const error = await call("/lost").catch((caught: unknown) => caught);
    expect(received.map(request => request.url)).toEqual(["/before", "/lost"]);
    expect(error).toStrictEqual(new Error(problem));
    // A client may hold a request on a reused connection safe to repeat, so the lost one must be on such a connection.
    expect(connections.openedWhenLost).toBe(1);
    await expect(call("/after")).resolves.toEqual(answered);
    expect(received.map(request => [request.method, request.url])).toEqual([
      [method, "/before"],
      [method, "/lost"],
      [method, "/after"],
    ]);
  });
});
