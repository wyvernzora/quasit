import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { expect, it } from "vitest";

import { openMcp } from "../mcp-server.js";
import type { Received } from "../server.js";
import { answer, serveRaw, type RawMessage } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);
const done = { content: [{ type: "text", text: "done" }] };
const failure = new Error("Call failed for policy/write");
const refusal = '{"error":"misdirected"}';
const head = (status: string, type = "application/json") =>
  `HTTP/1.1 ${status}\r\nContent-Type: ${type}\r\nContent-Length: ${String(refusal.length)}\r\n\r\n`;
const misdirected = head("421 Misdirected Request");
const cutRefusal = misdirected + refusal.slice(0, 9);

/** What `call` returned or threw, or "pending" when it has not settled in two seconds. */
const outcome = (call: Promise<unknown>) =>
  Promise.race([call.catch((error: unknown) => error), delay(2000).then(() => "pending")]);

type Refuse = (response: ServerResponse) => unknown;

const refusals: [string, Refuse][] = [
  ["a whole 421", ({ socket }) => socket?.write(misdirected + refusal)],
  [
    "a 421 whose body comes after its headers",
    async ({ socket }) => {
      socket?.write(misdirected);
      await delay(50);
      socket?.write(refusal);
    },
  ],
  ["a 421 that breaks off", ({ socket }) => socket?.end(cutRefusal)],
  ["a 421 that is an event stream", ({ socket }) => socket?.write(head("421 M", "text/event-stream") + refusal)],
  ["a 401", response => response.writeHead(401, { "www-authenticate": "Bearer" }).end()],
  ["a 403", response => response.writeHead(403, { "www-authenticate": 'Bearer error="insufficient_scope"' }).end()],
  ["a redirect", response => response.writeHead(307, { location: "/mcp" }).end()],
];

/** The method of a message and what it was called with, or what stands for a request that lost its body. */
function sent({ body }: Received) {
  if (!body) {
    return "a request without a body";
  }
  const { method, params } = JSON.parse(body) as RawMessage & { params?: { arguments?: { reply: string } } };
  return params?.arguments ? `${method} ${params.arguments.reply}` : method;
}

/** A server that refuses a call for "refused", never answers one for "held" and answers any other. */
async function refusing(refuse: Refuse) {
  const held = Promise.withResolvers<undefined>();
  const tools = [{ name: "write", inputSchema: { type: "object" } }];
  const { received, url } = await serveRaw(tools, (message, response) => {
    const reply = (message.params as { arguments?: { reply: string } } | undefined)?.arguments?.reply;
    if (reply === "refused") {
      refuse(response);
    } else if (reply === "held") {
      held.resolve(undefined);
    } else if (reply) {
      answer(response, message.id, done);
    }
    return reply !== undefined;
  });
  const { policy, close } = openMcp(url);
  const [tool] = await policy.list(signal());
  const call = (reply: string, given = signal()) => outcome(Promise.resolve(tool?.execute({ reply }, given)));
  return { received, held: held.promise, call, close };
}

it.each(refusals)("sends a call once that is answered with %s", { timeout: 10000 }, async (_, refuse) => {
  const { received, held, call, close } = await refusing(refuse);
  expect(await call("answered")).toEqual(done);
  const refused = await call("refused");
  const controller = new AbortController();
  const following = call("held", controller.signal);
  await Promise.race([held, delay(2000)]);
  controller.abort();
  const aborted = await following;
  // A closed connection has nothing left to send, so what was received until then is all there is.
  await close();
  const handshake = ["initialize", "notifications/initialized"];
  expect(received.map(sent).filter(message => message !== "notifications/cancelled")).toEqual([
    ...handshake,
    "tools/list",
    "tools/call answered",
    "tools/call refused",
    // The failed call retired its session, so the next one opens another.
    ...handshake,
    "tools/call held",
  ]);
  expect(refused).toStrictEqual(failure);
  expect(aborted).toStrictEqual(failure);
});

it("settles every one of many calls whose 421 breaks off", { timeout: 10000 }, async () => {
  const { received, call, close } = await refusing(({ socket }) => socket?.end(cutRefusal));
  const calls = Array.from({ length: 10 }, () => call("refused", AbortSignal.timeout(6000)));
  expect(await Promise.all(calls)).toStrictEqual(calls.map(() => failure));
  await close();
  expect(received.map(sent).filter(message => message.startsWith("tools/call") || !message.includes("/"))).toEqual([
    "initialize",
    ...calls.map(() => "tools/call refused"),
  ]);
});

const message = (id: number | undefined, rest: object) => JSON.stringify({ jsonrpc: "2.0", id, ...rest });

// The SDK answers each of these with a second call when the server speaks a later revision of the protocol.
it.each([
  ["asks for more input", { result: { ...done, resultType: "input_required", requestState: "more" } }],
  ["finds its headers wrong", { error: { code: -32020, message: "Header mismatch" } }],
])("sends a call once to a server that %s", async (_, reply) => {
  const tools = [{ name: "write", inputSchema: { type: "object" } }];
  const { methods, url } = await serveRaw(tools, ({ method, id }, response) => {
    if (method === "tools/call") {
      response.writeHead(200, { "content-type": "application/json" }).end(message(id, reply));
    }
    return method === "tools/call";
  });
  const { policy, close } = openMcp(url);
  const [tool] = await policy.list(signal());
  await tool?.execute({}, signal()).catch(() => undefined);
  await close();
  expect(methods.filter(method => method === "tools/call")).toHaveLength(1);
});

it("does not speak to a server that answers the handshake with a later revision", async () => {
  const { methods, url } = await serveRaw([], ({ method, id }, response) => {
    if (method === "initialize") {
      const serverInfo = { name: "later", version: "1.0.0" };
      answer(response, id, { protocolVersion: "2026-07-28", capabilities: { tools: {} }, serverInfo });
    }
    return method === "initialize";
  });
  const { policy, close } = openMcp(url);
  await expect(policy.list(signal())).rejects.toThrow("protocol version is not supported");
  await close();
  expect(methods).toEqual(["initialize"]);
});
