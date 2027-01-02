import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { expect, it, onTestFinished, vi } from "vitest";

import { taskVerdict } from "../../../src/saved/check/result.js";
import { evidenceCodec } from "../../../src/saved/check/run/stored-evidence.js";
import type { SelectionResult } from "../../../src/saved/check/selection/checks.js";
import type { SaveResult } from "../../../src/saved/save/result.js";
import { readEvidence } from "../../../src/store/saved/validation/evidence.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { startedProcesses } from "../../support/processes.js";
import { nameOfTask, taskIdOf } from "../../support/saved/by-name.js";
import { askedTest, selectionOf } from "../../support/saved/checking.js";
import { staying } from "../../support/saved/checks.js";
import { openedWorkspace } from "../../support/saved/opened-checks.js";
import { verdicts } from "../../support/saved/reports.js";
import { id } from "../../support/saved/saving.js";
import { objectOf } from "../../support/saved/selections.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const checkers = vi.hoisted(() => ({ newer: 0 }));

vi.mock(import("../../../src/saved/check/context.js"), async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    contextIdOf: (context, version?: number) =>
      actual.contextIdOf(context, version ?? actual.checkersVersion + checkers.newer),
  };
});

const leaseMs = 120_000;
const count = (type: string) => JSON.stringify(objectOf({ count: type }));

/** Its result is of any type, so that it stays valid whatever its schema says. */
const callee = {
  ...createTask("b", 'export default () => ({ count: JSON.parse("1") });\n'),
  outputSchemaText: count("number"),
};
const caller = {
  ...createTask(
    "a",
    `import type { Context } from "./types.js";
export default async (_: object, { tools }: Context) => ({ next: (await tools.callee({})).count + 1 });
`,
    [{ alias: "callee", select: "b" }],
  ),
  outputSchemaText: JSON.stringify(objectOf({ next: "number" })),
};
const plain = (name: string, value = "{}") => createTask(name, `export default () => (${value});\n`);

const taskOf = ({ tasks }: SaveResult, name: string) => {
  const { taskId = "", versionId = "" } = tasks.find(({ taskId }) => taskId === taskIdOf(name)) ?? {};
  return { taskId, versionId };
};
const edited = (original: ReturnType<typeof taskOf>, fields: object) => ({
  versions: [original],
  edits: [{ op: "editTask", taskId: original.taskId, ...fields }],
});

/** The verdict on each task of a review or a test, and whether there is evidence of it. */
function told(result: SelectionResult) {
  if (result.state !== "checked") {
    throw new Error("Not checked: " + JSON.stringify(result));
  }
  return { verdicts: verdicts(result.report), isEvidence: result.validation !== undefined };
}

withPostgres("the opened checks of saved versions", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** `a` calls `b`. Both are saved, prepared and checked. */
  async function checkedCaller(...others: object[]) {
    const workspace = await openedWorkspace(url(), opening);
    const server = workspace.open(workspace.saving);
    const { result } = await server.save({ edits: [caller, callee, ...others] });
    await workspace.settled();
    const review = (snapshotId: string, actor = "ann") =>
      server.selections.check(selectionOf(actor, snapshotId), staying());
    return { workspace, server, result, review, a: taskOf(result, "a"), b: taskOf(result, "b") };
  }

  it("refuse the caller of a task whose result alone was changed, though its product stays", async () => {
    const { workspace, server, result, review, a, b } = await checkedCaller();
    expect(told(await review(result.draftId))).toEqual({
      verdicts: { [a.taskId]: "valid", [b.taskId]: "valid" },
      isEvidence: true,
    });
    const productOfCaller = `SELECT product_digest FROM quasit_task_outcome WHERE version_id = '${a.versionId}'`;
    const before = await workspace.rowsOf(productOfCaller);

    const saved = await server.save(edited(b, { outputSchemaText: count("string") }));
    const found = { [a.taskId]: "invalid TS2322", [b.taskId]: "valid" };
    expect(told(await review(saved.result.draftId))).toEqual({ verdicts: found, isEvidence: false });
    await workspace.settled();
    const feedback = await workspace.feedback();
    expect(feedback && verdicts(feedback.report)).toEqual(found);
    expect(workspace.prepare.mock.calls.map(([{ taskId }]) => nameOfTask(taskId)).toSorted()).toEqual(["a", "b", "b"]);
    expect(await workspace.rowsOf(productOfCaller)).toEqual(before);
    expect(await workspace.evidence()).toHaveLength(1);
    expect(workspace.failures).toEqual([]);
  });

  it("go by the newest save, whose feedback leaves out what a review then finds", async () => {
    const { workspace, server, result, review, a, b } = await checkedCaller(plain("broken", "1"), plain("other"));
    const broken = taskOf(result, "broken");
    const other = taskOf(result, "other");
    const early = Promise.withResolvers<string>();
    const isSaved = Promise.withResolvers<undefined>();
    const pending: unknown[] = [];
    workspace.hooks.checked = async ({ attemptId }) => {
      early.resolve(attemptId);
      await isSaved.promise;
      pending.push((await workspace.pendingCheck())?.scope.draft, (await workspace.feedback())?.scope.draft);
    };
    await server.save(edited(other, { source: "export default () => ({ other: 1 });\n" }));
    await early.promise;
    const saved = await server.save(edited(b, { outputSchemaText: count("string") }));
    isSaved.resolve(undefined);
    await workspace.settled();
    // The first check came to an end before the second did, and changed neither the row nor the feedback.
    expect(pending).toEqual([3n, 1n, 3n, 1n]);
    const feedback = await workspace.feedback();
    expect(feedback?.scope).toMatchObject({
      draft: 3n,
      coverage: { changed: [b.taskId, other.taskId].toSorted(), callers: [a.taskId] },
    });
    const found = { [a.taskId]: "invalid TS2322", [b.taskId]: "valid", [other.taskId]: "valid" };
    expect(feedback && verdicts(feedback.report)).toEqual(found);
    expect(told(await review(saved.result.draftId))).toEqual({
      verdicts: { ...found, [broken.taskId]: "invalid TS2322" },
      isEvidence: false,
    });
    expect(await workspace.evidence()).toEqual([]);
  });

  it("read nothing of a version or a product for someone who may not ask", async () => {
    const { workspace, result, review } = await checkedCaller();
    workspace.prepare.mockClear();
    workspace.bytesRead();
    expect(await review(result.draftId, "eve")).toEqual({ state: "refused", reason: "unauthorized" });
    const unread = workspace.bytesRead();
    expect(unread.length).toBeGreaterThan(0);
    expect(unread.filter(({ bytes }) => bytes > 0)).toEqual([]);
    expect(workspace.prepare).not.toHaveBeenCalled();
    expect(told(await review(result.draftId)).isEvidence).toBe(true);
    const products = workspace.bytesRead().filter(({ statement }) => statement.includes("outcome.product,"));
    expect(products).toMatchObject([{ bytes: expect.toSatisfy((bytes: number) => bytes > 0) as number }]);
  });

  it("read nothing of a version for who may not ask any more once the turn of their check comes", async () => {
    const { workspace, server, result, review, b } = await checkedCaller();
    const isQueued = Promise.withResolvers<undefined>();
    const isBegun = Promise.withResolvers<undefined>();
    workspace.hooks.checked = async () => {
      isBegun.resolve(undefined);
      await isQueued.promise;
      workspace.bytesRead();
    };
    const first = review(result.draftId);
    await isBegun.promise;
    const testOfCallee = askedTest(id(b.taskId));
    const test = () => server.selections.check(selectionOf("ben", result.draftId, testOfCallee), staying());
    const second = test();
    await vi.waitFor(async () => {
      expect(await workspace.pins()).toHaveLength(2);
    });
    workspace.allowed.delete("ben");
    isQueued.resolve(undefined);
    expect(told(await first).isEvidence).toBe(true);
    expect(await second).toEqual({ state: "refused", reason: "unauthorized" });
    const versionsRead = () => workspace.bytesRead().filter(({ bytes }) => bytes > 0);
    expect(versionsRead()).toEqual([]);
    workspace.allowed.add("ben");
    delete workspace.hooks.checked;
    expect(told(await test()).isEvidence).toBe(true);
    expect(versionsRead()).not.toEqual([]);
  });

  type Workspace = Awaited<ReturnType<typeof checkedCaller>>["workspace"];

  it.each<[string, (workspace: Workspace) => unknown]>([
    ["attempt", ({ pool }) => pool.query("UPDATE quasit_check_attempt SET attempt_id = 'other'")],
    [
      "settings",
      ({ setContext, context }) => {
        setContext({ settings: { ...context().settings, digest: "other" } });
      },
    ],
    ["checkers", () => (checkers.newer = 1)],
    ["hour", ({ setClock }) => setClock(leaseMs)],
  ])("store no evidence of what was checked before there were other %s", async (_, change) => {
    onTestFinished(() => void (checkers.newer = 0));
    const { workspace, result, review } = await checkedCaller();
    workspace.hooks.checked = async () => {
      await change(workspace);
    };
    expect(await review(result.draftId)).toEqual({ state: "stale" });
    expect(await workspace.evidence()).toEqual([]);
    delete workspace.hooks.checked;
  });

  it("store evidence that is taken neither for that of another scope nor once it was changed", async () => {
    const { workspace, server, result, review, a } = await checkedCaller();
    const { pool } = workspace;
    const testOfCaller = { kind: "test", root: id(a.taskId) } as const;
    await review(result.draftId);
    await server.selections.check(selectionOf("ann", result.draftId, askedTest(testOfCaller.root)), staying());
    const stored = await workspace.evidence();
    const [full, test] = ["full", "test"].map(scope => {
      const row = stored.find(one => one.scope === scope);
      return { id: String(row?.id), bytes: row?.evidence as Buffer };
    });
    if (!full || !test) {
      throw new Error("Not both were stored");
    }
    const scopes = [
      [full, { kind: "review" }],
      [test, testOfCaller],
    ] as const;
    const read = async ([{ id: validationId }, scope]: (typeof scopes)[number]) => {
      const asked = { snapshotId: result.draftId, scope };
      return (await readEvidence(pool, validationId, asked))?.subject.scope;
    };
    const write = (validationId: string, bytes: Uint8Array) =>
      pool.query("UPDATE quasit_validation SET evidence = $2 WHERE id = $1", [validationId, bytes]);
    const damaged = { message: "Stored evidence is not of what it is stored for" };
    const { test: digests } = evidenceCodec.decode(test.bytes).context;
    expect(await Promise.all(scopes.map(read))).toEqual([{ kind: "review" }, { ...testOfCaller, test: digests }]);
    await write(full.id, test.bytes);
    await write(test.id, full.bytes);
    for (const one of scopes) {
      await expect(read(one)).rejects.toMatchObject(damaged);
    }
    const { product } = evidenceCodec.decode(full.bytes).subject.tasks[0] ?? {};
    await write(full.id, Buffer.from(full.bytes.toString().replace(String(product), "0".repeat(64))));
    await expect(read(scopes[0])).rejects.toMatchObject(damaged);
    await write(full.id, full.bytes);
    expect(await read(scopes[0])).toEqual({ kind: "review" });
  });

  it("go on after their process was killed in the middle of a check, with a neighbour and then the same", async () => {
    const { last } = startedProcesses();
    const { workspace, server, b, review } = await checkedCaller();
    const before = await workspace.feedback();
    const isKilled = Promise.withResolvers<undefined>();
    workspace.hooks.begun = () => {
      delete workspace.hooks.begun;
      last().kill("SIGKILL");
      isKilled.resolve(undefined);
    };
    const { result } = await server.save(edited(b, { source: "export default () => ({ count: 2 });\n" }));
    await isKilled.promise;
    const reviewed = await review(result.draftId);
    expect(Object.values(told(reviewed).verdicts)).toEqual(["valid", "valid"]);
    expect(workspace.failures).toMatchObject([{ reason: "exited" }]);
    expect(await workspace.pendingCheck()).toMatchObject({ scope: { draft: 2n } });
    expect(await workspace.feedback()).toEqual(before);
    await workspace.settled();
    const feedback = await workspace.feedback();
    expect(feedback).toMatchObject({ scope: { draft: 2n } });
    expect(feedback?.report.tasks.map(taskVerdict)).toEqual(["valid", "valid"]);
    expect(workspace.failures).toHaveLength(1);
  });

  it("leave no claim behind and start nothing more once their server has closed them", async () => {
    const { workspace, server, result, review, b } = await checkedCaller();
    const isBegun = Promise.withResolvers<undefined>();
    const begun = vi.fn(() => {
      isBegun.resolve(undefined);
    });
    workspace.hooks.begun = begun;
    // The stores are closed well before the check would notice that its process has ended.
    workspace.hooks.checked = () => sleep(500);
    // Its caller may be told nothing, once the stores are closed.
    const running = Promise.allSettled([review(result.draftId)]);
    await isBegun.promise;
    const testOfCallee = askedTest(id(b.taskId));
    const waiting = server.selections.check(selectionOf("ben", result.draftId, testOfCallee), staying());
    await vi.waitFor(async () => {
      expect(await workspace.pins()).toHaveLength(2);
    });
    await server.save({ edits: [plain("later")] });

    const closed = server.close();
    await workspace.closePreparer();
    await closed;
    await workspace.stores.close();
    expect(await workspace.checkAttempts()).toEqual([]);
    expect(await waiting).toEqual({ state: "busy" });
    await running;
    expect(begun).toHaveBeenCalledTimes(1);
    expect(await workspace.pendingCheck()).toMatchObject({ scope: { draft: 2n } });
  });

  it("go on by themselves after a version failed three times in a row, once it can be prepared", async () => {
    const workspace = await openedWorkspace(url(), opening);
    for (let failure = 0; failure < 3; failure += 1) {
      workspace.prepare.mockResolvedValueOnce({ state: "unavailable", reason: "exited" });
    }
    // The waits of the feed in their order, each of which passes at once by every clock.
    const waits = [1_000, 5_000, 30_000, 300_000];
    const setTimer = globalThis.setTimeout;
    let now = 0;
    const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation((act: () => void, ms?: number) => {
      if (ms !== waits[0]) {
        return setTimer(act, ms);
      }
      now += waits.shift() ?? 0;
      return setTimer(() => void workspace.setClock(now).then(act), 0);
    });
    onTestFinished(() => {
      timers.mockRestore();
    });
    await workspace.open(workspace.saving).save({ edits: [plain("a")] });
    await workspace.settled();
    expect((await workspace.feedback())?.report.tasks.map(taskVerdict)).toEqual(["valid"]);
    expect(workspace.prepare).toHaveBeenCalledTimes(4);
    expect(workspace.failures).toMatchObject(Array.from({ length: 4 }, () => ({ reason: "exited" })));
  });

  it("take up what a server that was killed had claimed, once its claim ran out", async () => {
    const workspace = await openedWorkspace(url(), opening);
    await workspace.save({ edits: [caller, callee] });
    const pending = await workspace.pendingCheck();
    const [{ path } = {}] = await workspace.rowsOf("SELECT current_schema() || ',pg_catalog' AS path");
    await workspace.stores.close();
    const host = fileURLToPath(new URL("../../support/saved/checking-host.ts", import.meta.url));
    const server = spawn(process.execPath, [host, String(path), JSON.stringify(workspace.context())], {
      detached: true,
      env: { ...process.env, QUASIT_CHECKING_HOST_DATABASE_URL: url() },
      stdio: ["ignore", "pipe", "inherit"],
    });
    onTestFinished(() => void server.kill("SIGKILL"));
    expect(String((await once(server.stdout, "data"))[0])).toBe("claimed\n");
    server.kill("SIGKILL");
    await once(server, "exit");

    const { saving } = await workspace.restart();
    const [claim] = await workspace.checkAttempts();
    expect(claim).toBeDefined();
    expect(await workspace.pendingCheck()).toEqual(pending);
    await workspace.setClock(leaseMs);
    const next = workspace.open(saving);
    await workspace.settled();
    const feedback = await workspace.feedback();
    expect(feedback).toMatchObject({ scope: { draft: 1n } });
    expect(feedback?.attemptId).not.toBe(claim?.attempt_id);
    expect(feedback?.report.tasks.map(taskVerdict)).toEqual(["valid", "valid"]);
    expect(workspace.failures).toEqual([]);
    expect(await next.save({ edits: [plain("later")] })).toMatchObject({ heads: { draftSeq: 2n } });
    await workspace.settled();
  });
});
