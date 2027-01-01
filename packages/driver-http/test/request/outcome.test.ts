import type { ServerResponse } from "node:http";

import { expect, it, vi } from "vitest";

import type { HandedRequest } from "@quasit/connections";
import { httpConnectionWith } from "@quasit/driver-http";

import { connectHttp, serve } from "../support/server.js";

const refused = new Error("refused");

/** What a host is told of one request to a server that answers with `respond`, until the connection is gone. */
async function told(respond: (response: ServerResponse) => unknown, handOff = () => undefined) {
  const { origin } = await serve((_, response) => void respond(response));
  const notes: string[] = [];
  const requests = new Set<HandedRequest>();
  const note =
    (name: string) =>
    (request: HandedRequest): undefined => {
      notes.push(name);
      requests.add(request);
    };
  const handing = (request: HandedRequest): undefined => {
    note("handed")(request);
    handOff();
  };
  const outcome = { answered: note("answered"), ended: note("ended") };
  const { tool } = await connectHttp(origin, httpConnectionWith(handing, undefined, outcome));
  await tool.execute({ method: "POST", path: "/" }, AbortSignal.timeout(2000)).then(
    () => notes.push("returned"),
    () => notes.push("failed"),
  );
  await vi.waitFor(() => {
    expect(notes).toContain("ended");
  }, 1000);
  expect(requests.size).toBe(1);
  return notes.filter(name => name !== "ended");
}

it.each([
  ["a result", (response: ServerResponse) => response.end("ok"), "returned"],
  ["a 500", (response: ServerResponse) => response.writeHead(500).end("broken"), "returned"],
  ["a 421", (response: ServerResponse) => response.writeHead(421, { "content-length": 2 }).end("no"), "returned"],
  ["more than it reads", (response: ServerResponse) => response.end("x".repeat(1048577)), "failed"],
])("tells its host of an answer that is %s before it says how the request ended", async (_, respond, how) => {
  expect(await told(respond)).toEqual(["handed", "answered", how]);
});

it.each([
  ["no answer", (response: ServerResponse) => response.socket?.destroy()],
  [
    "a part of an answer",
    ({ socket }: ServerResponse) => socket?.end("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\ntrue"),
  ],
  ["an answer without an end", ({ socket }: ServerResponse) => socket?.end("HTTP/1.1 200 OK\r\n\r\ntrue")],
])("tells its host of no answer when a request got %s", async (_, respond) => {
  expect(await told(respond)).toEqual(["handed", "failed"]);
});

it("tells its host of the end of a request that it refused", async () => {
  const refusing = () => {
    throw refused;
  };
  expect(await told(response => response.end(), refusing)).toEqual(["handed", "failed"]);
});
