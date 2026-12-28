import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { ClientError, listCommand, listContracts, listUsage } from "@quasit/client";

const refused = "The server must be an http: URL on localhost or 127.0.0.1, with no user or password";
const empty = { tools: [], unreachable: [], unusable: [] };

afterEach(() => {
  vi.restoreAllMocks();
});

/** A server on 127.0.0.1 that answers every request with `handler` and counts the connections it accepts. */
async function stub(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handler);
  let connections = 0;
  server.on("connection", () => connections++);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    if (server.listening) {
      await once(server, "close");
    }
  });
  const { port } = server.address() as AddressInfo;
  return { port, url: `http://127.0.0.1:${String(port)}`, connections: () => connections };
}

const answering = (status: number, body: string, headers: Record<string, string> = {}) =>
  stub((_, response) => {
    response.writeHead(status, { "content-type": "application/json", ...headers }).end(body);
  });

/** Run the command, expecting it to fail with one line on stderr and nothing on stdout. Resolves with that line. */
async function failing(args: string[]) {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await listCommand(args, output);
  expect({ status, log: output.log.mock.calls }).toEqual({ status: 1, log: [] });
  expect(output.error.mock.calls).toHaveLength(1);
  const [line] = output.error.mock.calls[0] as [string];
  expect(line).not.toContain("\n");
  return line;
}

test.each([[["--bogus"]], [["extra"]], [["--server"]], [["--server", "http://127.0.0.1:1", "extra"]], [["-s", "x"]]])(
  "the arguments %j print the usage and send nothing",
  async args => {
    const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
    expect(await failing(args)).toBe(listUsage);
    expect(fetching).not.toHaveBeenCalled();
  },
);

test.each([
  "http://example.com:8081",
  "http://127.0.0.2:8081",
  "http://localhost.example:8081",
  "http://0.0.0.0:8081",
  "ftp://localhost/",
  "http://[::1]:8081",
  "http://user@127.0.0.1:8081",
  "http://user:pass@localhost:8081",
  "http://:pass@127.0.0.1:8081",
  "127.0.0.1:8081",
  "not a url",
  "",
])("the server %j is refused before any request is sent", async server => {
  // Rejects, so that no request leaves the machine even if one is made.
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  expect(await failing(["--server", server])).toBe(refused);
  expect(fetching).not.toHaveBeenCalled();
});

test("an https: URL of a listening loopback port is refused without a connection to it", async () => {
  const listening = await answering(200, "{}");
  const line = await failing(["--server", `https://127.0.0.1:${String(listening.port)}`]);
  expect(line).toBe(refused);
  expect(listening.connections()).toBe(0);
});

test("without --server the command asks 127.0.0.1:8081", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(empty));
  const output = { log: vi.fn(), error: vi.fn() };
  expect(await listCommand([], output)).toBe(0);
  expect(fetching.mock.calls[0]?.[0]).toEqual(new URL("http://127.0.0.1:8081/contracts"));
  expect(output.log.mock.calls).toEqual([[JSON.stringify(empty, null, 2)]]);
});

test("a server that cannot be reached is named", async () => {
  // A port that was free a moment ago and that nothing listens on now.
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  expect(await failing(["--server", `http://127.0.0.1:${String(port)}`])).toBe(
    `No complete answer came from http://127.0.0.1:${String(port)}`,
  );
});

test.each([
  [503, JSON.stringify({ code: "unavailable" }), "The server answered 503 unavailable"],
  [400, JSON.stringify({ code: "invalid", runId: "r1" }), "The server answered 400 invalid"],
  [500, JSON.stringify({ code: "two\nlines" }), "The server answered 500"],
  [404, "Not found", "The server answered 404"],
  [201, JSON.stringify(empty), "The server answered 201"],
])("an answer of %i is printed with the API's code", async (status, body, line) => {
  const { url } = await answering(status, body);
  expect(await failing(["--server", url])).toBe(line);
});

/** A tool entry as `GET /contracts` lists it. */
const tool = (name: string) => ({ name, kind: "connection", driver: "mcp", description: "", input: {}, output: {} });

test("a well-formed answer with every optional field is printed", async () => {
  const list = {
    tools: [{ ...tool("a/b"), schemaTier: "foreign", readOnly: true }, tool("c")],
    unreachable: ["d"],
    unusable: ["a/c"],
    commit: "0a",
  };
  const { url } = await answering(200, JSON.stringify(list));
  const output = { log: vi.fn(), error: vi.fn() };
  expect(await listCommand(["--server", url], output)).toBe(0);
  expect(output.log.mock.calls).toEqual([[JSON.stringify(list, null, 2)]]);
});

test.each([
  "not json",
  "[]",
  JSON.stringify({ tools: [] }),
  JSON.stringify({ ...empty, unreachable: "none" }),
  JSON.stringify({ ...empty, tools: [{ name: "echo" }] }),
  JSON.stringify({ ...empty, unreachable: [1] }),
  JSON.stringify({ ...empty, commit: 7 }),
  JSON.stringify({ tools: [], unreachable: [] }),
  JSON.stringify({ ...empty, unusable: [1] }),
  JSON.stringify({ ...empty, tools: [{ ...tool("a"), schemaTier: 42 }] }),
  JSON.stringify({ ...empty, tools: [{ ...tool("a"), schemaTier: "strict" }] }),
  JSON.stringify({ ...empty, tools: [{ ...tool("a"), readOnly: false }] }),
  JSON.stringify({ ...empty, tools: [{ ...tool("a"), readOnly: "true" }] }),
  JSON.stringify({ ...empty, tools: [{ ...tool("a"), kind: "other" }] }),
])("the answer %s is not a list of contracts", async body => {
  const { url } = await answering(200, body);
  expect(await failing(["--server", url])).toBe("The server's answer is not a list of contracts");
});

test("a redirect is not followed", async () => {
  const elsewhere = await answering(200, JSON.stringify(empty));
  const { url } = await answering(302, "", { location: elsewhere.url + "/contracts" });
  expect(await failing(["--server", url])).toBe("The server answered 302");
  expect(elsewhere.connections()).toBe(0);
});

test.each([
  ["accepts and never answers", () => undefined],
  [
    "sends its status and then trickles the body",
    (_: IncomingMessage, response: ServerResponse) => {
      response.writeHead(200, { "content-type": "application/json" });
      const timer = setInterval(() => response.write(" "), 50);
      response.on("close", () => {
        clearInterval(timer);
      });
    },
  ],
])("a server that %s is given up on at the deadline", async (_, handler) => {
  const { url } = await stub(handler);
  const failure: unknown = await listContracts(url, 500).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ClientError);
  expect((failure as Error).message).toBe(`No complete answer came from ${url}`);
});

test("controls and bidirectional marks in foreign text are printed escaped, and the JSON reads back the same", async () => {
  const raw = "\u007f\u0080\u009b[31m\u009f\u061c\u200e\u200f\u2028\u2029\u202a\u202e\u2066\u2069";
  const list = { ...empty, tools: [{ ...tool("a/b"), description: "x" + raw + "\\" + raw }] };
  const { url } = await answering(200, JSON.stringify(list));
  const output = { log: vi.fn(), error: vi.fn() };
  expect(await listCommand(["--server", url], output)).toBe(0);
  const [[printed]] = output.log.mock.calls as [[string]];
  expect(printed).not.toMatch(/[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  expect(printed).toContain("\\u009b[31m");
  expect(JSON.parse(printed)).toEqual(list);
});
