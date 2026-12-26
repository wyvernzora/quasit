import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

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
    if (server.listening) await once(server, "close");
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

test.each([[[]], [["bogus"]], [["export", "extra"]], [["export", "--bogus"]], [["export", "--server"]]])(
  "the arguments %j print the usage and send nothing",
  async args => {
    const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
    expect(await failing(args)).toBe(settingsUsage);
    expect(fetching).not.toHaveBeenCalled();
  },
);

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
