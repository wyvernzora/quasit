import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { onTestFinished, vi } from "vitest";

/** What the stub answers one request with: a status and a JSON body. */
export type Reply = readonly [number, unknown];

/**
 * A server on 127.0.0.1 that answers `POST /runs` with `started` and each `GET /runs/<id>` with the next of `reads`,
 * the last one again once they run out, and `GET /commit` as a server that reads a working tree. It records every request as `<method> <path> <body>`.
 */
export async function runServer(reads: readonly Reply[], started: Reply = [202, { runId: "r1" }]) {
  const asked: string[] = [];
  const bodies: unknown[] = [];
  let next = 0;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      asked.push(`${request.method ?? ""} ${request.url ?? ""}`);
      if (request.method === "POST") {
        bodies.push(JSON.parse(body));
      }
      const [status, answer] =
        request.url === "/commit"
          ? [200, {}]
          : request.method === "POST" && request.url === "/runs"
            ? started
            : (reads[Math.min(next++, reads.length - 1)] ?? [404, {}]);
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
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
  return { url: `http://127.0.0.1:${String(port)}`, asked, bodies };
}

/** A run as `GET /runs/<id>` answers it. */
export const run = (status: string, events: readonly object[] = []) => ({
  run: { runId: "r1", task: "a/b", startedAt: 1, status, test: true },
  events,
});

/** A directory holding `files`, removed when the test ends. */
export async function directory(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "quasit-cases-")));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

/** Run a command with output captured. */
export async function capture(
  command: (args: string[], output: Pick<Console, "log" | "error">) => Promise<number>,
  args: string[],
) {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await command(args, output);
  const lines = (calls: unknown[][]) => calls.map(call => String(call[0]));
  return { status, log: lines(output.log.mock.calls), error: lines(output.error.mock.calls) };
}
