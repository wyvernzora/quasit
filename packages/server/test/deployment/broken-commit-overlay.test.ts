import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, type JsonObject, type RunEvent } from "@quasit/core";
import { openServer } from "@quasit/server";

import { commit } from "../../../../test/git-fixture.js";
import { call, settledRun } from "../support/api-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** An overlay that deletes the manifest that keeps the commit from loading. */
const fixing = { "tasks/bad/task.yaml": null };

/** A server with overlays on at `main` of a repository whose only commit holds `echo` and a manifest that does not parse. */
async function brokenServer() {
  const { root, head } = await repository({ ...echoing("first"), "tasks/bad/task.yaml": "description: Bad\n" });
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    overlays: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  const post = (path: string, body: object) => call(port, "POST", path, JSON.stringify(body));
  /** The output of the run `body` starts, once it has ended, or its refusal. */
  async function ran(body: object) {
    const started = await post("/runs", body);
    if (started.status !== 202) {
      return { status: started.status, json: started.json };
    }
    const { events } = (await settledRun(port, (started.json as { runId: string }).runId)).json as {
      events: RunEvent[];
    };
    const end = events.findLast(event => event.type === "finished");
    return { output: end?.type === "finished" ? (end.output?.value as JsonObject) : undefined };
  }
  return { root, head, server, port, post, ran };
}

test("an overlay over a commit that does not load is judged by itself, and nothing else loads", async () => {
  const s = await brokenServer();
  expect((await s.post("/check", { overlay: fixing })).json).toMatchObject({ ok: true, commit: s.head });
  expect(await s.ran({ task: "echo", input: { a: 1 }, test: {}, overlay: fixing })).toEqual({
    output: { a: 1, from: "first" },
  });
  expect((await s.post("/check", {})).json).toMatchObject({ ok: false, commit: s.head });
  expect(await s.ran({ task: "echo", input: {} })).toMatchObject({ status: 400, json: { code: codes.invalid } });
  await expect(s.server.engine.invoke("echo", {})).rejects.toMatchObject({ code: codes.invalid });
});

test("after a pull of a fixed commit every load is on that commit", async () => {
  const s = await brokenServer();
  await rm(join(s.root, "tasks/bad"), { recursive: true });
  const to = commit(s.root);
  expect((await s.post("/pull", {})).json).toEqual({ commit: to, previous: s.head, changed: true });
  expect((await s.post("/check", {})).json).toMatchObject({ ok: true, commit: to });
  expect(await s.ran({ task: "echo", input: { a: 1 } })).toEqual({ output: { a: 1, from: "first" } });
  const changed = { "tasks/echo/task.ts": echoing("overlay")["tasks/echo/task.ts"] };
  expect(await s.ran({ task: "echo", input: {}, test: {}, overlay: changed })).toEqual({ output: { from: "overlay" } });
});
