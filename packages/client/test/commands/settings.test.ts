import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { settingsCommand, settingsUsage } from "@quasit/client";

afterEach(() => {
  vi.restoreAllMocks();
});

const document = {
  workflows: [
    {
      id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11",
      name: "tickets-quick",
      task: "support/sweep-tickets",
      trigger: { source: "schedule", with: { cron: "0 * * * *" } },
      enabled: true,
    },
  ],
  connections: {},
  server: { captureConversation: true },
};
const problems = [{ path: "/settings/workflows/0/task", code: "invalid", message: "Unknown task" }];

/** A server on 127.0.0.1 whose `handler` answers each request, given its body, recording what each asked for. */
async function stub(handler: (request: IncomingMessage, response: ServerResponse, body: string) => void) {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      asked.push(`${request.method ?? ""} ${request.url ?? ""} ${body}`.trim());
      handler(request, response, body);
    });
  });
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
  return { url: `http://127.0.0.1:${String(port)}`, asked };
}

const answering = (status: number, body: unknown) =>
  stub((_, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });

async function run(args: string[]) {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await settingsCommand(args, output);
  return { status, log: output.log.mock.calls as string[][], error: output.error.mock.calls as string[][] };
}

/** Run the command, expecting one line on stderr, nothing on stdout and status 1. Resolves with that line. */
async function failing(args: string[]) {
  const { status, log, error } = await run(args);
  expect({ status, log, lines: error.length }).toEqual({ status: 1, log: [], lines: 1 });
  const line = error[0]?.[0] ?? "";
  expect(line).not.toContain("\n");
  return line;
}

test("export prints the settings object of GET /settings and nothing else", async () => {
  const { url, asked } = await answering(200, { version: 4, settings: document, problems });
  expect(await run(["export", "--server", url])).toEqual({
    status: 0,
    log: [[JSON.stringify(document, null, 2)]],
    error: [],
  });
  expect(asked).toEqual(["GET /settings"]);
});

test("without --server export asks 127.0.0.1:8081", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ version: 0, settings: {} }));
  expect((await run(["export"])).status).toBe(0);
  expect(fetching.mock.calls[0]?.[0]).toEqual(new URL("http://127.0.0.1:8081/settings"));
});

test.each([
  [[]],
  [["bogus"]],
  [["export", "extra"]],
  [["export", "--bogus"]],
  [["export", "--server"]],
  [["apply"]],
  [["apply", "a.yaml", "b.yaml"]],
  [["apply", "a.yaml", "--bogus"]],
  [["--server", "http://127.0.0.1:1", "a.yaml"]],
])("the arguments %j print the usage and send nothing", async args => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  expect(await failing(args)).toBe(settingsUsage);
  expect(fetching).not.toHaveBeenCalled();
});

test("export shares the URL rule and the failure lines of list", async () => {
  const fetching = vi.spyOn(globalThis, "fetch");
  expect(await failing(["export", "--server", "http://example.com:8081"])).toBe(
    "The server must be an http: URL on localhost or 127.0.0.1, with no user or password",
  );
  expect(fetching).not.toHaveBeenCalled();
  const unavailable = await answering(503, { code: "unavailable" });
  expect(await failing(["export", "--server", unavailable.url])).toBe("The server answered 503 unavailable");
});

test.each([
  "[]",
  JSON.stringify({ version: 1 }),
  JSON.stringify({ version: 1, settings: [] }),
  JSON.stringify({ version: -1, settings: {} }),
  JSON.stringify({ version: "1", settings: {} }),
])("the answer %s is not a settings document", async body => {
  const { url } = await answering(200, body);
  expect(await failing(["export", "--server", url])).toBe("The server's answer is not a settings document");
});

/** A file holding `text`, or a directory when it is undefined, removed when the test finishes. */
async function file(text: string | undefined, name = "settings.yaml") {
  const directory = await mkdtemp(join(tmpdir(), "quasit-settings-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, name);
  if (text === undefined) {
    await mkdir(path);
  } else {
    await writeFile(path, text);
  }
  return path;
}

/** A server that holds version 4 and answers `PUT /settings` with `status` and `body`. */
const holding = (status: number, body: unknown) =>
  stub((request, response) => {
    const answer = request.method === "GET" ? { version: 4, settings: {}, problems: [] } : body;
    response.writeHead(request.method === "GET" ? 200 : status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer));
  });

const yaml = `workflows:
  - id: 0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11
    name: tickets-quick
    task: support/sweep-tickets
    trigger: { source: schedule, with: { cron: "0 * * * *" } }
    enabled: true
server: { captureConversation: true }
`;

test("apply sends the file's document over the version it read and prints the stored version with its problems", async () => {
  const { url, asked } = await holding(200, { version: 5, settings: document, problems });
  const written = { workflows: document.workflows, server: document.server };
  expect(await run(["apply", await file(yaml), "--server", url])).toEqual({
    status: 0,
    log: [[JSON.stringify({ version: 5, problems }, null, 2)]],
    error: [],
  });
  expect(asked).toEqual(["GET /settings", "PUT /settings " + JSON.stringify({ version: 4, settings: written })]);
});

test("apply reads a JSON file and sends its content unchanged, whatever it leaves out", async () => {
  const { url, asked } = await holding(200, { version: 5, settings: document, problems: [] });
  const sent = { workflows: [], extra: [1, "two"] };
  const { status } = await run(["apply", await file(JSON.stringify(sent), "settings.json"), "--server", url]);
  expect(status).toBe(0);
  expect(asked[1]).toBe("PUT /settings " + JSON.stringify({ version: 4, settings: sent }));
});

test.each([
  [
    400,
    { code: "invalid", message: "Duplicate workflow name at /settings/workflows/1/name" },
    'The server answered 400 invalid: "Duplicate workflow name at /settings/workflows/1/name"',
  ],
  [
    409,
    { code: "conflict" },
    "The server answered 409 conflict: the settings changed after they were read, so run the command again",
  ],
  [503, { code: "closed" }, "The server answered 503 closed"],
  [200, { version: 5, settings: {} }, "The server's answer is not a stored settings document"],
])("a write answered %i fails with one line", async (status, body, line) => {
  const { url, asked } = await holding(status, body);
  expect(await failing(["apply", await file(yaml), "--server", url])).toBe(line);
  expect(asked).toHaveLength(2);
});

test("apply to a server that cannot be reached names it", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Refused"));
  expect(await failing(["apply", await file(yaml)])).toBe("No complete answer came from http://127.0.0.1:8081");
  expect(fetching).toHaveBeenCalledTimes(1);
});

const secret = "sk_live_51HxQqmKdD2Ta5ehUuhf7NpR4";

test.each<[string, string | undefined, (path: string) => string]>([
  ["a file that is missing", "", path => `The settings file ${JSON.stringify(path + ".missing")} could not be read`],
  ["a directory", undefined, path => `The settings file ${JSON.stringify(path)} could not be read`],
  [
    "a YAML error",
    `connections: { ${secret}\n`,
    path => `${JSON.stringify(path)}: Invalid YAML (BAD_INDENT) at line 2, column 1`,
  ],
  [
    "a repeated key",
    `${secret}: 1\n${secret}: 2\n`,
    path => `${JSON.stringify(path)}: Invalid YAML (DUPLICATE_KEY) at line 2, column 1`,
  ],
  [
    "an infinite number",
    `server: { limits: { timeoutMs: .inf } }\nkey: ${secret}\n`,
    path => `${JSON.stringify(path)}: Expected JSON-compatible YAML with finite numbers and no alias`,
  ],
  [
    "an alias",
    `connections: &a { key: ${secret} }\nserver: *a\n`,
    path => `${JSON.stringify(path)}: Expected JSON-compatible YAML with finite numbers and no alias`,
  ],
])("%s sends no request and quotes none of the file", async (_, text, line) => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const path = await file(text);
  const given = text === "" ? path + ".missing" : path;
  const printed = await failing(["apply", given]);
  expect(printed).toBe(line(path));
  expect(printed).not.toContain(secret);
  expect(fetching).not.toHaveBeenCalled();
});

test.each([
  ["a missing", undefined, (name: string) => `The settings file ${name} could not be read`],
  ["an unparsable", "workflows: [\n", (name: string) => `${name}: Invalid YAML (BAD_INDENT) at line 2, column 1`],
])("%s file whose name holds controls is named on one line with each control escaped", async (_, text, line) => {
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const directory = await file(undefined, "names");
  const path = join(directory, "bad\nfile\u001b[2J.yaml");
  if (text !== undefined) {
    await writeFile(path, text);
  }
  const printed = await failing(["apply", path]);
  expect(printed).not.toMatch(/\p{Cc}/u);
  expect(printed).toBe(line(JSON.stringify(path)));
});
