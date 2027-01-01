import { expect, it, vi } from "vitest";

import type { TestMay } from "../../../src/saved/admit/asked.js";
import type { VersionId } from "../../../src/saved/identity/ids.js";
import { decisions } from "../../support/durable/decisions.js";
import { modelServer } from "../../support/durable/model-server.js";
import { type CalledCase, caseWorkspace } from "../../support/saved/case-tests.js";
import { carryingOut } from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 90_000 });

const one = { n: 1 };
const other = { found: true, value: 2 };
const sent = { sent: true };
const key = { key: "k" };
/** An input that the contract of `kv/get` refuses. */
const unfit = { key: "" };
/** A recorded answer for an input that no call below has. */
const elsewhere = (select: string) => [select, { n: 9 }, sent] as const;

interface Row extends CalledCase {
  readonly may?: readonly ("send" | "kept")[];
  /** Whether the test may ask the model. */
  readonly pays?: boolean;
  /** With the reason, if it has one. */
  readonly verdict: readonly [outcome: string, reason?: string];
  /** The target and the mode of each call, and whether an answer was missed. */
  readonly told: readonly (readonly [target: string, mode: string, missed?: "missed"])[];
}

const rows = {
  "a full replay, whose inputs differ by nested keys or by a zero and have an answer twice": {
    calls: [
      ["send", { a: { x: 0, y: 1 } }],
      ["send", { a: { y: 1, x: 0 } }],
      ["send", { a: { x: -0, y: 1 } }],
      ["kept", key],
      ["copy", one],
    ],
    fixtures: [
      ["mail/send", { a: { x: 0, y: 1 } }, { nth: 1 }],
      ["mail/send", { a: { x: 0, y: 1 } }, { nth: 1 }],
      ["mail/send", { a: { y: 1, x: 0 } }, { nth: 2 }],
      ["mail/send", { a: { x: -0, y: 1 } }, { nth: 3 }],
      ["kv/get", null, other],
    ],
    expected: [{ nth: 1 }, { nth: 2 }, { nth: 3 }, other, one],
    verdict: ["passed"],
    told: [
      ["mail/send", "pinned"],
      ["mail/send", "pinned"],
      ["mail/send", "pinned"],
      ["kv/get", "mocked"],
      ["copy", "ran"],
    ],
  },
  "inputs that no target takes": {
    calls: [
      ["kept", unfit],
      ["choosy", { items: 1 }],
    ],
    fixtures: [["kv/get", null, other], elsewhere("kv/get"), elsewhere("throwing")],
    expected: ["failed", "failed"],
    verdict: ["passed"],
    told: [
      ["kv/get", "rejected"],
      ["throwing", "rejected"],
    ],
  },
  "an answer that nobody waited for": {
    calls: [["send", one, "left"]],
    fixtures: [["mail/send", one, sent]],
    verdict: ["incomplete", "uncovered_call"],
    told: [["mail/send", "refused"]],
  },
  "a fixed answer for a missed one": {
    calls: [["send", one]],
    fixtures: [elsewhere("mail/send"), ["mail/send", null, sent]],
    expected: [sent],
    verdict: ["incomplete", "missed_answer"],
    told: [["mail/send", "mocked", "missed"]],
  },
  "a private state for a missed one": {
    calls: [["kept", key]],
    fixtures: [elsewhere("kv/get")],
    may: ["kept"],
    verdict: ["incomplete", "missed_answer"],
    told: [["kv/get", "private", "missed"]],
  },
  "a real call for a missed one": {
    calls: [["send", one]],
    fixtures: [elsewhere("mail/send")],
    may: ["send"],
    verdict: ["incomplete", "missed_answer"],
    told: [["mail/send", "live", "missed"]],
  },
  "a refusal for a missed one, in a run that failed": {
    calls: [["send", one]],
    fails: true,
    fixtures: [elsewhere("mail/send")],
    verdict: ["incomplete", "missed_answer"],
    told: [["mail/send", "refused", "missed"]],
  },
  "a real call": {
    calls: [["send", one]],
    may: ["send"],
    verdict: ["incomplete", "real_call"],
    told: [["mail/send", "live"]],
  },
  "a private state": {
    calls: [["kept", key]],
    may: ["kept"],
    verdict: ["incomplete", "uncovered_call"],
    told: [["kv/get", "private"]],
  },
  "a call that the test may not make": {
    calls: [["send", one]],
    expected: ["failed"],
    verdict: ["incomplete", "uncovered_call"],
    told: [["mail/send", "refused"]],
  },
  "a request to a model": {
    calls: [["clerk", one]],
    pays: true,
    verdict: ["incomplete", "model_request"],
    told: [["clerk", "ran"]],
  },
  "a model that the test may not ask": {
    calls: [["clerk", one]],
    expected: ["failed"],
    verdict: ["incomplete", "model_request"],
    told: [["clerk", "ran"]],
  },
  "a case of a task that is a model's, which the test may not ask": {
    of: "answering",
    verdict: ["incomplete", "model_request"],
    told: [],
  },
  "a run that failed": {
    calls: [["copy", one]],
    fails: true,
    verdict: ["failed", "run_failed"],
    told: [["copy", "ran"]],
  },
  "another output": {
    calls: [["copy", { a: 1, b: 2 }]],
    expected: [{ b: 2, a: 1 }],
    verdict: ["failed", "other_output"],
    told: [["copy", "ran"]],
  },
} satisfies Record<string, Row>;

const table: Readonly<Record<string, Row>> = rows;

withPostgres("the verdict on a test of a saved case", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("says whether the case was replayed and why not, with what answered each call", async () => {
    const workspace = await caseWorkspace(url(), opening, table);
    const { start, targets, taskOf, verdictOf, versionOf } = workspace;
    const grant = { provider: "anthropic", model: "claude-haiku-4-5", maxRequests: 1, maxTokens: 1_000 };
    const paid = { taskId: taskOf("clerk"), version: versionOf("clerk") as VersionId, ...grant };
    const mayOf = ({ may = [], pays = false }: Row): TestMay => ({
      live: may.map(alias => targets[alias]),
      modelGrants: pays ? [paid] : [],
    });
    const runs = new Map<string, string>();
    for (const [name, row] of Object.entries(table)) {
      runs.set(name, await start(name, mayOf(row)));
    }
    const [replay = ""] = runs.values();
    expect(await verdictOf(replay)).toEqual({ outcome: "pending" });

    const provider = await modelServer({ call: "submit_response", input: {} });
    const { output } = await carryingOut(workspace, {}, { provider });
    const found: Record<string, object> = {};
    for (const [name, runId] of runs) {
      // A run that failed rejects.
      await output(runId).catch(() => undefined);
      const verdict = await verdictOf(runId);
      const calls = verdict && "calls" in verdict ? verdict.calls : [];
      found[name] = {
        verdict: [verdict?.outcome, ...(verdict && "reason" in verdict ? [verdict.reason] : [])],
        told: calls.map(({ target, mode, isMissed }) => [target, mode, ...(isMissed ? ["missed"] : [])]),
      };
    }
    expect(provider.received).toHaveLength(1);
    expect(found).toEqual(
      Object.fromEntries(Object.entries(table).map(([name, { verdict, told }]) => [name, { verdict, told }])),
    );

    expect(await verdictOf(replay, { rows: 3 })).toMatchObject({ outcome: "incomplete", reason: "steps" });
    // Up to the open of its call, which can have been sent.
    const sent = await verdictOf(runs.get("a real call") ?? "", { rows: 4 });
    expect(sent).toMatchObject({ reason: "steps", calls: [{ mode: "live" }] });
    // The result of its first call, after what was discovered, the open and the turn of its task and the call's open.
    await workspace.pool.query("DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = 4", [
      replay,
    ]);
    expect(await verdictOf(replay)).toMatchObject({
      ...{ outcome: "incomplete", reason: "steps" },
      calls: [{ mode: "refused" }, { mode: "pinned" }, {}, {}, {}],
    });
  });
});
