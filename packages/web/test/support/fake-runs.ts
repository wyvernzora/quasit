import { vi } from "vitest";

import type { StartRunBody } from "@quasit/api";

import { runOf } from "./test-runs.js";

/**
 * A server that runs what `POST /runs` asks, every other request going to the `fetch` stubbed before. A run stays
 * running until the test ends it by its number, from 0, with its root's output, or ends at once with what `output`
 * gives for its body. Each run records `commit`. `refuse` answers the starts, and `lose` the reads, with a refusal.
 */
export function fakeRuns() {
  const server = {
    commit: undefined as string | undefined,
    bodies: [] as StartRunBody[],
    reads: [] as string[],
    output: undefined as ((body: StartRunBody) => Record<string, unknown>) | undefined,
    refuse: undefined as (() => Response) | undefined,
    lose: undefined as (() => Response) | undefined,
    end: (index: number, output: Record<string, unknown>) => void ended.set(index, output),
  };
  const ended = new Map<number, Record<string, unknown>>();
  const commits: (string | undefined)[] = [];
  const start = (init: RequestInit) => {
    const body = JSON.parse(init.body as string) as StartRunBody;
    const index = server.bodies.push(body) - 1;
    commits.push(server.commit);
    if (server.output) {
      ended.set(index, server.output(body));
    }
    return Response.json({ runId: String(index) }, { status: 202 });
  };
  const read = (path: string) => {
    server.reads.push(path);
    const runId = path.slice("/runs/".length);
    const output = ended.get(Number(runId));
    const calls = [{ id: "root", name: "t", at: 1, ...(output && { output }) }];
    const answer = runOf(calls, output ? "succeeded" : "running", runId);
    const commit = commits[Number(runId)];
    return Response.json({ ...answer, run: { ...answer.run, ...(commit !== undefined && { commit }) } });
  };
  const others = globalThis.fetch;
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (!path.startsWith("/runs")) {
      return others(path, init);
    }
    return Promise.resolve(
      init?.method === "POST" ? (server.refuse?.() ?? start(init)) : (server.lose?.() ?? read(path)),
    );
  });
  return server;
}
