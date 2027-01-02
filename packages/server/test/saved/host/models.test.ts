import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import type { SavedModelGrant } from "../../../src/saved/admit/asked.js";
import type { VersionId } from "../../../src/saved/identity/ids.js";
import { decisions } from "../../support/durable/decisions.js";
import { modelServer, tokens } from "../../support/durable/model-server.js";
import { everything, treesAt } from "../../support/durable/tree-reading.js";
import {
  carryingOut,
  changingIds,
  queued,
  runningWorkspace,
  type RunningWorkspace,
  startOf,
} from "../../support/saved/run-host.js";
import { id } from "../../support/saved/saving.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const named = { provider: "anthropic", model: "claude-haiku-4-5" };
const letter = { to: "the team" };
const replies = [
  { call: "send", input: letter },
  { call: "submit_response", input: { done: true } },
];

/**
 * A test that may call what the tasks call, unless it may call nothing live, with a grant for the clerk that differs
 * from the right one by this.
 */
const testOf = (workspace: RunningWorkspace, input: object, grant?: Partial<SavedModelGrant>, isLive = true) => {
  const { mailId, taskOf, versionOf } = workspace;
  const own = { taskId: taskOf("clerk"), version: versionOf("clerk") as VersionId };
  const live = [
    { kind: "builtin", id: changingIds["lease/claim"] },
    { kind: "connection", id: id(mailId), tool: "send" },
  ] as const;
  const modelGrants = grant ? [{ ...own, ...named, maxRequests: 2, maxTokens: 1_000, ...grant }] : [];
  return provenTest(workspace, {
    root: taskOf("asking"),
    may: { live: isLive ? live : [], modelGrants },
    given: { input: { ...input }, answers: [] },
  });
};

/** What was charged to the run, in order. */
async function chargedTo({ pool }: RunningWorkspace, runId: string) {
  const { rows } = await pool.query(
    `SELECT path, attempt::int, task, revision, provider, model, used_tokens::int AS used
      FROM quasit_model_spend WHERE execution_id = $1 ORDER BY path, attempt`,
    [runId],
  );
  return rows as unknown[];
}

withPostgres("a run of saved tasks that asks a model", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each<{ what: string; grant?: Partial<SavedModelGrant>; isLive?: boolean; isPaid: boolean }>([
    { what: "a live run", isLive: true, isPaid: true },
    { what: "a test with a grant for it", grant: {}, isPaid: true },
    { what: "a test without a grant", isPaid: false },
    { what: "a test with a grant for another model", grant: { model: "claude-sonnet-4-5" }, isPaid: false },
  ])("is charged for what it sends as $what", async ({ grant, isLive, isPaid }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { server, versionOf, taskOf } = workspace;
    const provider = await modelServer(...replies);
    const runId = await queued(workspace, isLive ? startOf(workspace, "asking") : await testOf(workspace, {}, grant));
    const { output } = await carryingOut(workspace, {}, { provider });
    await expect(output(runId)).resolves.toEqual(isPaid ? { done: true } : { code: "unavailable" });
    const conversations = [["user"], ["user", "assistant", "user"]];
    const roles = provider.received.map(({ messages }) => messages.map(message => (message as { role: string }).role));
    expect(roles).toEqual(isPaid ? conversations : []);
    expect(server.calls.map(({ input }) => input)).toEqual(isPaid ? [letter] : []);
    const charge = { path: "0/0", task: taskOf("clerk"), revision: versionOf("clerk"), ...named, used: tokens };
    expect(await chargedTo(workspace, runId)).toEqual(isPaid ? [0, 1].map(attempt => ({ ...charge, attempt })) : []);
  });

  it("calls what the run reaches by the names that people gave it, to the model and in its tree", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { mailId, taskOf } = workspace;
    const provider = await modelServer(...replies);
    const runId = await queued(workspace, await testOf(workspace, {}, {}, false));
    const { output } = await carryingOut(workspace, {}, { provider });
    await expect(output(runId)).resolves.toEqual({ done: true });
    const refusal = "Refused in a test run. Name it in live or give it an answer: mail/send";
    expect(JSON.stringify(provider.received)).toContain(refusal);
    expect(JSON.stringify(provider.received)).not.toMatch(new RegExp([mailId, taskOf("clerk")].join("|")));
    const read = await treesAt(workspace.url);
    const taskTarget = (name: string) => ({ kind: "task", id: taskOf(name) });
    const sending = {
      ...{ name: "mail/send", target: { kind: "connection", id: mailId, tool: "send" } },
      errorText: { value: refusal },
    };
    const clerk = {
      name: "clerk",
      target: taskTarget("clerk"),
      children: expect.arrayContaining([expect.objectContaining(sending)]) as unknown,
    };
    expect(await read({ id: runId }, everything)).toMatchObject({
      tree: { calls: [{ name: "asking", target: taskTarget("asking"), children: [clerk] }] },
    });
  });

  it.each([
    { run: "test", charges: 0 },
    // Its leases are in the database, which is asked for them only after the charge.
    { run: "live run", charges: 1 },
  ])("sends nothing of a $run whose lease is over as it asks", async ({ run, charges }) => {
    const workspace = await runningWorkspace(url(), opening);
    const provider = await modelServer(...replies);
    const lent = { lent: true };
    const live = { ...startOf(workspace, "asking"), input: lent };
    const runId = await queued(workspace, run === "test" ? await testOf(workspace, lent, {}) : live);
    const before = () => setTimeout(1_100);
    const { output } = await carryingOut(workspace, {}, { provider: { ...provider, before } });
    await expect(output(runId)).resolves.toEqual({ code: "lease_lost" });
    expect(provider.received).toEqual([]);
    expect(await chargedTo(workspace, runId)).toHaveLength(charges);
  });
});
