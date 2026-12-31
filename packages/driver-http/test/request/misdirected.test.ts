import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { connectHttp, serve } from "../support/server.js";

const signal = () => AbortSignal.timeout(5000);
const refusal = '{"error":"misdirected"}';
const head = `HTTP/1.1 421 Misdirected Request\r\nContent-Type: application/json\r\nContent-Length: ${String(refusal.length)}\r\n\r\n`;
const whole = { status: 421, json: { error: "misdirected" } };
const cut = new Error("Response failed for tickets-api/request");

/** What `call` returned or threw, or "pending" when it has not settled in two seconds. */
const outcome = (call: Promise<unknown>) =>
  Promise.race([call.catch((error: unknown) => error), delay(2000).then(() => "pending")]);

/** Each part is written on its own, some time after the one before it. */
async function writeApart({ socket }: ServerResponse, first: string, rest: string) {
  socket?.write(first);
  await delay(50);
  socket?.write(rest);
}

const answers: [string, (response: ServerResponse) => unknown, unknown][] = [
  ["a whole 421", response => response.socket?.write(head + refusal), whole],
  ["a 421 whose body comes after its headers", response => writeApart(response, head, refusal), whole],
  ["a 421 that breaks off", response => response.socket?.end(head + refusal.slice(0, 9)), cut],
];

/** A server that refuses /refused, never answers /held and answers anything else. */
async function refusing(refuse: (response: ServerResponse) => unknown) {
  const held = Promise.withResolvers<undefined>();
  let connections = 0;
  const { server, received, origin } = await serve((request, response) => {
    if (request.url === "/refused") {
      refuse(response);
    } else if (request.url === "/held") {
      held.resolve(undefined);
    } else {
      response.end("ok");
    }
  });
  server.on("connection", () => connections++);
  return { received, held: held.promise, opened: () => connections, ...(await connectHttp(origin)) };
}

describe.each([
  ["a GET", "GET", {}, ""],
  ["a POST without a body", "POST", {}, ""],
  ["a POST with a JSON body", "POST", { body: { title: "Where is my parcel?" } }, '{"title":"Where is my parcel?"}'],
])("%s", (_, method, content, sent) => {
  it.each(answers)("is sent once when it is answered with %s", { timeout: 10000 }, async (_, refuse, expected) => {
    const { received, held, opened, tool, close } = await refusing(refuse);
    const call = (path: string, given = signal()) => tool.execute({ method, path, ...content }, given);
    await call("/before");
    // The client frees the connection in an immediate of its own, and the refused request must be on that connection.
    await new Promise(resolve => setImmediate(resolve));
    const answer = await outcome(call("/refused"));
    const openedWhenRefused = opened();
    const controller = new AbortController();
    const following = outcome(call("/held", controller.signal));
    await Promise.race([held, delay(2000)]);
    controller.abort();
    const aborted = await following;
    // A closed connection has nothing left to send, so the count after it is the last one.
    await close();
    expect(received.map(request => [request.method, request.url, request.body])).toEqual([
      [method, "/before", sent],
      [method, "/refused", sent],
      [method, "/held", sent],
    ]);
    expect(aborted).toStrictEqual(new Error("Request failed for tickets-api/request"));
    expect(answer).toStrictEqual(expected);
    expect(openedWhenRefused).toBe(1);
  });
});

it("settles every one of many calls whose 421 breaks off", { timeout: 10000 }, async () => {
  const { received, tool, close } = await refusing(response => response.socket?.end(head + refusal.slice(0, 9)));
  // Each fails for the lost body, well before its signal would end it.
  const calls = Array.from({ length: 10 }, () =>
    outcome(tool.execute({ method: "GET", path: "/refused" }, AbortSignal.timeout(6000))),
  );
  const outcomes = await Promise.all(calls);
  expect(outcomes).toStrictEqual(calls.map(() => cut));
  await close();
  expect(received).toHaveLength(10);
});
