import { expect, it, onTestFinished } from "vitest";

import { openPostgres } from "@quasit/store-postgres";

import { asAdmin, limits, withPostgres } from "../../../store-postgres/test/database.js";
import { serveCommand } from "../../src/serve/command.js";
import { fakeInference, serverWorkspace } from "../support/server-workspace.js";

import { countingFiles } from "./postgres-workspace.js";

withPostgres("quasit serve losing its database lock during start-up", (url, database) => {
  it("fails start-up and leaves the run of the server that took the lock alone", async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    onTestFinished(() => {
      process.off("unhandledRejection", onRejection);
    });
    const workspace = await serverWorkspace(countingFiles(1));
    const opening = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const lines: string[] = [];
    const code = serveCommand(["serve", "--workspace", workspace, "--api-port", "0"], {
      env: { DATABASE_URL: url() },
      signals: { on: () => undefined, off: () => undefined },
      // The lock is held by now. Hold start-up here while another server replaces this one.
      inference: async () => {
        opening.resolve(undefined);
        await gate.promise;
        return fakeInference().driver;
      },
      output: { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) },
    });
    await opening.promise;
    const holder = `SELECT pg_terminate_backend(pid) AS ended FROM pg_locks WHERE locktype = 'advisory' AND granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    expect((await asAdmin(holder, database)).rows).toEqual([{ ended: true }]);
    const next = await openPostgres(url(), limits);
    onTestFinished(() => next.close());
    await next.runs.create({ runId: "live", task: "flow", startedAt: 1 });
    gate.resolve(undefined);
    expect(await code).toBe(1);
    expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
      { level: "error", msg: "start-up failed", workspace, error: "Lost the database lock" },
    ]);
    expect(await next.runs.read("live")).toMatchObject({ status: "running" });
    await next.runs.append("live", { type: "ended", at: 2, status: "succeeded" });
    // Nothing the failed server left behind polls or writes: no trigger state, and the run is untouched.
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect((await asAdmin("SELECT trigger_id FROM quasit_trigger_states", database)).rows).toEqual([]);
    expect(await next.runs.read("live")).toMatchObject({ status: "succeeded" });
    expect(rejections).toEqual([]);
  });
});
