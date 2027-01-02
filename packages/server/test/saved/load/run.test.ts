import { expect, it, vi } from "vitest";

import type { EdgeDecorator, JsonObject } from "@quasit/core";

import { isolatedCalls } from "../../../dist/durable/discovery/isolated.js";
import { discover } from "../../../dist/durable/discovery/list.js";
import type { Listing } from "../../../dist/durable/frames/kinds.js";
import type { SavedRunBody } from "../../../dist/durable/frames/saved-run/body.js";
import { privateOperations } from "../../../dist/durable/private/operations.js";
import { savedEnvelope } from "../../../dist/saved/load/envelope.js";
import { type LoadingHost, loadRun } from "../../../dist/saved/load/run.js";
import { readCase } from "../../../dist/saved/read/case.js";
import { usedIdentity } from "../../../src/saved/admit/access.js";
import { isPassing } from "../../../dist/store/failure.js";
import type { Target } from "../../../src/saved/link/target.js";
import type { Start } from "../../../src/saved/start/start.js";
import { timeLeft } from "../../support/durable/clock.js";
import { decisions } from "../../support/durable/decisions.js";
import { fenced } from "../../support/durable/fence.js";
import { completed, principal as actor } from "../../support/durable/saves.js";
import { carriedOut, queuedArgument } from "../../support/saved/carried-out.js";
import { mail, token } from "../../support/saved/operations.js";
import { id, version } from "../../support/saved/saving.js";
import { startingWorkspace, type StartingWorkspace, storeId } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const plain = { type: "object" };
/** Its members are in an order of their own. */
const input = { z: 1, a: { y: 2, b: 3 } };
const sent = { contract: { name: "mail/send", description: "", input: plain, output: plain } };

const startOf = ({ taskOf }: StartingWorkspace, name = "round"): Start => ({
  ...{ kind: "task", taskId: taskOf(name), input, actor },
});

const loadingOn = ({ pool, requesting }: StartingWorkspace): LoadingHost => ({ db: pool, tools: requesting.tools });

/** All that a run is carried out with, as data. */
async function everythingOf(host: LoadingHost, body: SavedRunBody) {
  const envelope = savedEnvelope(body, await readCase(host.db, body.selectors));
  const { tasks, graph, terms } = await loadRun(host, body);
  return { envelope, terms, reached: graph.reached, tasks: (await tasks.snapshot()).tasks };
}

/** Change whatever a run of `round` was made from, and make it live. */
async function changeAll(workspace: StartingWorkspace) {
  const { cases, installing, mailId, offer, proven, publish, save, taskOf, versions, automationId } = workspace;
  const original = (name: string) => ({ taskId: taskOf(name), versionId: versions[name] });
  const edits = [
    { op: "editTask", taskId: taskOf("echo"), source: "export default () => ({ other: true });\n" },
    { op: "renameTask", taskId: taskOf("round"), name: "square" },
    { op: "renameTask", taskId: taskOf("echo"), name: "shout" },
    { op: "editCase", caseId: cases.answered?.caseId, inputText: "{}", fixtures: [] },
  ];
  const moved = { name: "post", address: "https://other.example.test/", tools: "all" };
  const off = { op: "switchAutomation", automationId, enabled: false };
  await installing(off, { ...mail, connectionId: mailId, ...moved }, token);
  offer(mailId, "post");
  const { result } = completed(await save({ versions: [original("echo"), original("round"), cases.answered], edits }));
  await publish(await proven(undefined, result.draftId));
}

withPostgres("what an admitted run is carried out with", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => startingWorkspace(url(), opening);

  it("is what it was admitted with, whatever is changed after that", async () => {
    const workspace = await workspaceOf();
    const host = loadingOn(workspace);
    const settings = await workspace.settings();
    const body = await queuedArgument(workspace, startOf(workspace));
    const test = await queuedArgument(
      workspace,
      await provenTest(workspace, {
        root: workspace.taskOf("round"),
        given: { caseId: workspace.cases.answered?.caseId ?? "" },
      }),
    );
    const before = [await everythingOf(host, body), await everythingOf(host, test)];
    await changeAll(workspace);
    expect([await everythingOf(host, body), await everythingOf(host, test)]).toEqual(before);

    const loaded = await loadRun(host, body);
    const [connection] = settings.connections;
    expect(loaded.terms.sources).toEqual([{ name: connection?.id, identity: connection && usedIdentity(connection) }]);
    const calls: unknown[] = [];
    const standIn: EdgeDecorator = (caller, binding, tool) => ({
      ...tool,
      execute: given => {
        calls.push([caller.manifest.name, binding.target, given]);
        return Promise.resolve(binding.target === "kv/get" ? { found: false } : { from: binding.target });
      },
    });
    const send = `${connection?.id ?? ""}/send`;
    const grants = [{ callerRevision: workspace.versions.round ?? "", alias: "send", target: send, allowed: true }];
    const listing: Listing = {
      ...{ name: connection?.id ?? "", status: "listed", grants },
      tools: [{ contract: { ...sent.contract, name: send }, driver: "http", schemaTier: "strict" }],
    };
    const output = await carriedOut(savedEnvelope(body, null), loaded, [listing], standIn);
    expect(output).toEqual({ input, child: input, sent: { from: send }, kept: { found: false } });
    expect(calls).toEqual([
      [workspace.taskOf("round"), send, input],
      [workspace.taskOf("round"), "kv/get", { key: "k", namespace: "notes" }],
    ]);
  });

  it("is refused to that run alone if any of it is not there as it was", async () => {
    const workspace = await workspaceOf();
    const { pool, versions } = workspace;
    const body = await queuedArgument(workspace, startOf(workspace));
    const other = await queuedArgument(workspace, startOf(workspace, "greet"));
    const host = loadingOn(workspace);
    const product = (change: string) => `${change} WHERE version_id = '${versions.echo ?? ""}'`;
    const withRoot = (changed: object): SavedRunBody => {
      const { selectors } = body;
      const tasks = selectors.tasks.map((task, index) => (index === 0 ? { ...task, ...changed } : task));
      return { ...body, selectors: { ...selectors, tasks } };
    };
    const toolsWith = (changed: object) =>
      host.tools.map(({ id, tool }) => ({ id, tool: { ...tool, contract: { ...tool.contract, ...changed } } }));
    await expect(loadRun({ ...host, tools: toolsWith({ description: "Another" }) }, body)).resolves.toBeDefined();
    const rows: Record<string, { sql?: string; body?: SavedRunBody; host?: Partial<LoadingHost>; damage: string }> = {
      "a missing product": { sql: product("DELETE FROM quasit_task_outcome"), damage: "damaged_record" },
      "a changed byte": {
        sql: product("UPDATE quasit_task_outcome SET product = set_byte(product, 9, get_byte(product, 9) # 1)"),
        damage: "damaged_record",
      },
      "another ABI": { body: withRoot({ abi: "typescript-0" }), damage: "unknown_abi" },
      "another driver": { body: withRoot({ driver: "other" }), damage: "unknown_driver" },
      "a tool of the server in another form": { host: { tools: toolsWith({ input: plain }) }, damage: "other_tool" },
      "a tool of the server that is gone": { host: { tools: [] }, damage: "other_tool" },
    };
    for (const [name, row] of Object.entries(rows)) {
      const db = await pool.connect();
      try {
        await db.query(`BEGIN; ${row.sql ?? ""}`);
        const changed = { ...host, ...row.host, db };
        await expect(loadRun(changed, row.body ?? body), name).rejects.toMatchObject({ damage: row.damage });
        expect((await loadRun(changed, other)).graph.reached, name).toHaveLength(1);
      } finally {
        await db.query("ROLLBACK");
        db.release();
      }
    }
    const away = { query: () => Promise.reject(Object.assign(new Error("gone"), { code: "ECONNREFUSED" })) };
    const failure: unknown = await loadRun({ ...host, db: away }, body).catch((error: unknown) => error);
    expect(isPassing(failure)).toBe(true);
  });

  it("is the same for a saved case and for its answers given to a test, which share nothing with live runs", async () => {
    const workspace = await workspaceOf();
    const { cases, mailId, taskOf, versions } = workspace;
    const host = loadingOn(workspace);
    const grant = { provider: "a", model: "b", maxRequests: 1, maxTokens: 10 };
    const may = {
      live: [{ kind: "builtin", id: storeId }] as const,
      modelGrants: [{ taskId: taskOf("echo"), version: version(versions.echo ?? ""), ...grant }],
    };
    const send: Target = { kind: "connection", id: id(mailId), tool: "send" };
    const answers = [
      { target: send, kind: "recorded", input, output: { sent: "recorded" } },
      { target: send, kind: "mock", output: { sent: "mock" } },
    ] as const;
    const argumentOf = async (given: Parameters<typeof provenTest>[1]) =>
      queuedArgument(workspace, await provenTest(workspace, { root: taskOf("round"), may, ...given }));
    const saved = await argumentOf({ given: { caseId: cases.answered?.caseId ?? "" } });
    const given = await argumentOf({ given: { input, answers } });
    const ofSaved = await everythingOf(host, saved);
    expect(await everythingOf(host, given)).toEqual(ofSaved);
    expect(JSON.stringify(ofSaved.envelope.input)).toBe(JSON.stringify(input));
    expect(ofSaved.terms.sources).toEqual([{ name: mailId, identity: null }]);
    expect(ofSaved.envelope.test?.modelGrants).toEqual([{ task: taskOf("echo"), revision: versions.echo, ...grant }]);
    const { graph, policy } = await loadRun(host, saved);
    const [root] = graph.reached;
    const allowed = root?.manifest.tools?.map(binding => [
      binding.alias,
      policy(root, binding, { kind: "host", contract: sent.contract }),
    ]);
    expect(allowed).toEqual([
      ["child", true],
      ["send", false],
      ["kept", true],
    ]);

    /** What a test comes to whose own tools act on a state of its own. */
    const outputOf = async (body: SavedRunBody): Promise<JsonObject> => {
      const loaded = await loadRun(host, body);
      const { graph, terms, policy } = loaded;
      const envelope = savedEnvelope(body, await readCase(host.db, body.selectors));
      const { fence } = fenced();
      const attempt = { checkOwner: () => Promise.resolve(), clock: timeLeft(60_000), terms, policy, fence };
      const park = () => Promise.reject(new Error("Nothing closes"));
      const asking = {
        ...attempt,
        graph,
        limits: envelope.limits,
        reach: undefined,
        late: new Set<never>(),
        stopping: new AbortController().signal,
        park,
      };
      const listing = await discover(asking, new AbortController().signal);
      const live = envelope.test?.live ?? [];
      const calls = isolatedCalls({ ...attempt, live, operations: privateOperations(Date.now), stop: () => undefined });
      return carriedOut(envelope, loaded, listing, calls);
    };
    const kept = { found: false };
    expect(await outputOf(saved)).toEqual({ input, child: input, sent: { sent: "recorded" }, kept });
    const childToo = [
      ...answers,
      { target: { kind: "task", id: taskOf("echo") }, kind: "mock", output: { n: 1 } },
    ] as const;
    const answered = await argumentOf({ given: { input: {}, answers: childToo } });
    expect(await outputOf(answered)).toEqual({ input: {}, child: { n: 1 }, sent: { sent: "mock" }, kept });
    const nothing = await argumentOf({ may: { live: [], modelGrants: [] }, given: { input, answers } });
    await expect(outputOf(nothing)).rejects.toMatchObject({ code: "tool" });
  });
});
