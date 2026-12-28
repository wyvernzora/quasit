import { expect, it, onTestFinished, test } from "vitest";

import { openServer } from "@quasit/server";

import { withPostgres } from "../../../store-postgres/test/database.js";
import { apiServer, call, settledRun } from "../support/api-workspace.js";
import { inference, serverWorkspace } from "../support/server-workspace.js";

import { tokenDriver } from "./token-driver.js";

/** A parent of 300 tokens that calls a child of 50, which fails after spending them. */
const files = {
  "tasks/parent/task.yaml": inference("fake/300", "tools: [{ alias: child, target: child }]\n"),
  "tasks/parent/task.md": "Ask the child.\n",
  "tasks/child/task.yaml": inference("fake/50/fail"),
  "tasks/child/task.md": "Answer.\n",
};

interface Tokens {
  from: string;
  to: string;
  hours: { from: string; tokens: Record<string, number> }[];
}

/** Each task's tokens over the whole window, so a run that ends on an hour's boundary still sums the same. */
async function totals(port: number) {
  const got = await call(port, "GET", "/runs/tokens");
  expect(got.status).toBe(200);
  const summed = new Map<string, number>();
  for (const { tokens } of (got.json as Tokens).hours) {
    for (const [task, count] of Object.entries(tokens)) {
      summed.set(task, (summed.get(task) ?? 0) + count);
    }
  }
  return Object.fromEntries(summed);
}

/** Start the run and wait until it has settled. */
async function settled(port: number, body: object) {
  const started = await call(port, "POST", "/runs", JSON.stringify(body));
  expect(started.status).toBe(202);
  await settledRun(port, (started.json as { runId: string }).runId);
}

test("counts the tokens of each call of a run and of a test run, as GET /runs/tokens answers", async () => {
  const { port } = await apiServer(files, tokenDriver);
  expect(await totals(port)).toEqual({});
  await settled(port, { task: "parent", input: {} });
  await expect.poll(() => totals(port)).toEqual({ parent: 300, child: 50 });
  await settled(port, { task: "child", input: {}, test: {} });
  await expect.poll(() => totals(port)).toEqual({ parent: 300, child: 100 });
});

withPostgres("token counts on a Postgres database", url => {
  it("survive a restart of the server over the same database", async () => {
    const workspace = await serverWorkspace(files);
    const open = async () => {
      const server = await openServer({
        workspace,
        env: { DATABASE_URL: url() },
        apiPort: 0,
        inference: () => Promise.resolve(tokenDriver),
      });
      onTestFinished(() => server.close({ graceMs: 0 }));
      return { server, port: server.apiPort ?? 0 };
    };
    const first = await open();
    await settled(first.port, { task: "parent", input: {} });
    // Shutdown waits for the counts under way, so they are stored before the database closes.
    await first.server.close({ graceMs: 0 });
    const second = await open();
    expect(await totals(second.port)).toEqual({ parent: 300, child: 50 });
  });
});
