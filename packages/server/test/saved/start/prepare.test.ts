import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import { openSavedRun } from "../../../dist/durable/frames/saved-run/argument.js";
import { prepareStart } from "../../../dist/saved/start/prepare.js";
import type { Start } from "../../../src/saved/start/start.js";
import { builtRing } from "../../support/durable/built-ring.js";
import { decisions } from "../../support/durable/decisions.js";
import { principal as actor } from "../../support/durable/saves.js";
import { id } from "../../support/saved/saving.js";
import { clockId, startingWorkspace } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

const at = Date.UTC(2026, 0, 2, 8);
const maxInputBytes = 64 * 1024 * 1024;

function nested(depth: number) {
  let input = {};
  for (let level = 0; level < depth; level += 1) {
    input = { input };
  }
  return input;
}

withPostgres("the preparation of a run", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => startingWorkspace(url(), opening);

  it("refuses what the settings, the tasks or the caller are to blame for, and names it", async () => {
    const workspace = await workspaceOf();
    const { requesting, setWorkflow, taskOf, workflowId, mailId } = workspace;
    const greet = taskOf("greet");
    const task = (input: object) => ({ kind: "task", taskId: greet, input, actor }) as Start;
    const poll = { kind: "poll", origin: "trigger", workflowId, items: [], claims: [] } as const;
    const test = await provenTest(workspace);
    const { validationId } = test;
    const send = { kind: "connection", id: id(mailId), tool: "send" } as const;
    const grant = {
      ...{ taskId: taskOf("prompted"), version: workspace.versions.prompted, provider: "a", model: "b" },
      ...{ maxRequests: 1, maxTokens: 1 },
    };
    const twice = await provenTest(workspace, {
      may: { live: [], modelGrants: [grant, grant] as typeof test.may.modelGrants },
    });
    const rows: readonly (readonly [Start, string, string])[] = [
      [{ kind: "workflow", workflowId: "another", actor }, "unknown_workflow", "another"],
      [poll, "scheduled", workflowId],
      [{ kind: "failure", taskId: greet, notice: {} as never }, "not_failure_task", greet],
      [{ kind: "task", taskId: id("gone"), input: {}, actor }, "unknown_task", "gone"],
      [{ kind: "task", taskId: id("\0"), input: {}, actor }, "unknown_task", "\0"],
      [task({ tone: 1 }), "input_refused", greet],
      [task({ other: NaN }), "unrecordable", greet],
      [task(nested(2000)), "unrecordable", greet],
      [task({ other: "x".repeat(maxInputBytes) }), "unrecordable", greet],
      [{ ...test, validationId: randomUUID() }, "unknown_check", ""],
      [{ ...test, validationId: "\0" }, "unknown_check", "\0"],
      [{ ...test, snapshotId: "another" }, "unknown_check", validationId],
      [{ ...test, given: { caseId: "another" } }, "unknown_check", validationId],
      [{ ...test, given: { input: {}, answers: [] } }, "unknown_check", validationId],
      [{ ...test, may: { live: [send], modelGrants: [] } }, "other_test", validationId],
      [twice, "grants_refused", twice.root],
    ];
    for (const [start, code, one] of rows) {
      expect(await prepareStart(requesting, randomUUID(), start), `${code} ${one}`).toMatchObject({
        ...{ state: "refused", refusals: [{ code, ...(one !== "" && { id: one }) }] },
      });
    }
    await setWorkflow({ producer: { kind: "poll", taskId: taskOf("letters"), everyMs: 60_000 }, enabled: false });
    const answers = [
      await prepareStart(requesting, randomUUID(), { kind: "workflow", workflowId, actor }),
      await prepareStart(requesting, randomUUID(), { kind: "schedule", workflowId, at }),
      await prepareStart(requesting, randomUUID(), poll),
      await prepareStart(requesting, randomUUID(), { ...poll, origin: "request" }),
    ];
    expect(answers.map(one => (one.state === "refused" ? one.refusals[0]?.code : one.state))).toEqual([
      ...["polled", "polled", "disabled", "ready"],
    ]);
    for (const runId of ["", "a\0", "\ud800"]) {
      await expect(prepareStart(requesting, runId, task({}))).rejects.toMatchObject({ code: "invalid" });
    }
    const byNobody = prepareStart(requesting, randomUUID(), { ...poll, origin: "request", actor: "" });
    await expect(byNobody).rejects.toMatchObject({ code: "invalid" });
  });

  it("seals for a test what it may really do and the answers that it is given", async () => {
    const workspace = await workspaceOf();
    const { mailId, prepared, taskOf, versions } = workspace;
    const send = { kind: "connection", id: id(mailId), tool: "send" } as const;
    const clock = { kind: "builtin", id: clockId } as const;
    const grant = {
      ...{ taskId: taskOf("prompted"), version: versions.prompted, provider: "a", model: "b" },
      ...{ maxRequests: 1, maxTokens: 10 },
    };
    const answers = [{ target: send, kind: "mock", output: { sent: true } }] as const;
    const may = { live: [clock], modelGrants: [grant] };
    const start = await provenTest(workspace, { may: may as never, given: { input: { asked: 1 }, answers } });
    const run = await prepared(start);
    const opened = await openSavedRun(run.admission.id, run.sealed, builtRing);
    expect(opened).toMatchObject({
      ...{ input: { asked: 1 }, test: { answers, modelGrants: [grant] }, authorities: [] },
      tools: [{ contract: { name: "time/now" } }],
      selectors: {
        basis: { kind: "test", case: null },
        tasks: [{ name: "timed", bindings: expect.any(Array) as unknown[] }, { name: "prompted" }],
      },
    });
    const allowed = opened.selectors.tasks.flatMap(({ bindings }) => bindings.map(one => [one.alias, one.allowed]));
    expect(Object.fromEntries(allowed)).toEqual({ ask: true, clock: true, send: false });
    expect(run).toMatchObject({ secrets: [], gates: ["server"] });
    // Of a saved case, which may call nothing but what its tasks bind and it answers for.
    const replay = await prepared(await provenTest(workspace));
    const { tools } = await openSavedRun(replay.admission.id, replay.sealed, builtRing);
    expect(tools.map(({ contract }) => contract.name)).toEqual(["time/now"]);
  });
});
