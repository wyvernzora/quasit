import { expect, it } from "vitest";

import type { PreparationRequest, UnavailableReason } from "../../../../src/saved/prepare/outcome.js";
import { encodeProduct, maxProductBytes } from "../../../../src/saved/prepare/product.js";
import { saveDraft } from "../../../../src/saved/save/save.js";
import { applyDraftSchema } from "../../../../src/store/saved/draft/schema.js";
import { pendingCheck } from "../../../../src/store/saved/draft/check.js";
import { readProduct } from "../../../../src/store/saved/products/outcomes.js";
import { decisions } from "../../../support/durable/decisions.js";
import { createTask, createTasks, completed } from "../../../support/durable/saves.js";
import { openTransactions } from "../../../support/durable/sessions.js";
import {
  heldRunner,
  onlyResult,
  preparationWorkspace,
  productOf,
  runner,
  start,
  throughDecisions,
} from "../../../support/saved/preparations.js";
import { id } from "../../../support/saved/saving.js";
import { parsedContract } from "../../../support/saved/contract.js";
import { withPostgres } from "../../../support/store/database.js";

const failed = (reason: UnavailableReason) => ({ state: "unavailable", reason }) as const;

const refusalOf = ({ taskId }: PreparationRequest) =>
  ({
    state: "refused",
    diagnostic: {
      subject: { kind: "task", taskId, field: "source" },
      code: "TS1005",
      message: "'}' expected.",
      line: 1,
    },
  }) as const;

withPostgres("the preparation of selected tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => preparationWorkspace(url(), opening);

  it("has one owner at a time, and nothing of one that was overtaken is stored or changes the next", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const { prepare, requests, begun, answer } = heldRunner();
    const one = workspace.coordinator(prepare);
    const other = workspace.coordinator(prepare);

    const both = [one.prepare(asked), other.prepare(asked)];
    const first = await begun(0);
    expect(onlyResult(await Promise.race(both))).toEqual({ state: "busy" });
    await workspace.setClock(59_999);
    expect(onlyResult(await other.prepare(asked))).toEqual({ state: "busy" });
    await workspace.setClock(60_000);
    expect(onlyResult(await other.prepare(asked))).toEqual({
      state: "unavailable",
      reason: "abandoned",
      retryAt: start + 61_000,
      isExhausted: false,
    });

    await workspace.setClock(61_000);
    const second = other.prepare(asked);
    await begun(1);
    const claimed = { claimed: true, until: 121_000, failures: 1, reason: "abandoned", retry: null };
    expect(await workspace.attempts()).toEqual([claimed]);
    answer(0, productOf(first, "late"));
    expect((await Promise.all(both)).map(onlyResult)).toContainEqual({ state: "stale" });
    expect(await workspace.outcomes()).toEqual([]);
    expect(await workspace.attempts()).toEqual([claimed]);

    await workspace.setClock(126_000);
    const third = one.prepare(asked);
    const last = await begun(2);
    const before = await workspace.attempts();
    answer(1, failed("exited"));
    expect(onlyResult(await second)).toEqual({ state: "stale" });
    expect(await workspace.attempts()).toEqual(before);

    const product = productOf(last);
    answer(2, product);
    expect(onlyResult(await third)).toEqual({ state: "prepared", digest: product.digest });
    expect(await workspace.outcomes()).toMatchObject([{ version: a?.versionId, digest: product.digest }]);
    expect(await workspace.attempts()).toEqual([]);
    expect(requests).toHaveLength(3);
  });

  it("stores nothing of an attempt that comes back after its claim ran out, also if nobody took it over", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const { prepare, begun, answer } = heldRunner();
    const late = workspace.coordinator(prepare).prepare(await workspace.pending(a?.taskId));
    const request = await begun(0);
    await workspace.setClock(60_000);
    answer(0, productOf(request));
    expect(onlyResult(await late)).toEqual({ state: "stale" });
    expect(await workspace.outcomes()).toEqual([]);
  });

  it("releases the claim and counts nothing where nothing was tried or trying again does not help", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const released = [{ claimed: false, until: null, failures: 0, reason: null, retry: null }];
    for (const answer of [
      { state: "busy" },
      failed("closed"),
      failed("record_too_large"),
      failed("unsupported_abi"),
      { state: "damaged" },
    ] as const) {
      const result = onlyResult(await workspace.coordinator(runner(() => answer).prepare).prepare(asked));
      expect(result).toEqual(answer.state === "unavailable" ? { ...answer, isExhausted: false } : answer);
      expect(await workspace.attempts()).toEqual(released);
    }
    const { prepare, requests } = runner();
    const small = workspace.coordinator(prepare, { limits: { recordBytes: 10 } });
    expect(onlyResult(await small.prepare(asked))).toMatchObject({ reason: "record_too_large", isExhausted: false });
    expect(requests).toEqual([]);
    expect(await workspace.attempts()).toEqual(released);
    // A raised limit is found by the next one who asks.
    expect(onlyResult(await workspace.coordinator(prepare).prepare(asked))).toMatchObject({ state: "prepared" });
    expect(onlyResult(await small.prepare(asked))).toMatchObject({ state: "prepared" });
    expect(await workspace.outcomes()).toHaveLength(1);
  });

  it.each<[string, { state: "busy" } | ReturnType<typeof failed>]>([
    ["had tried nothing", { state: "busy" }],
    ["reports a failure", failed("exited")],
  ])("changes no count once its claim ran out, when it %s", async (_, answer) => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const failing = workspace.coordinator(runner(() => failed("timeout")).prepare);
    for (const now of [0, 1_000]) {
      await workspace.setClock(now);
      expect(onlyResult(await failing.prepare(asked))).toMatchObject({ reason: "timeout", isExhausted: false });
    }
    await workspace.setClock(6_000);
    const held = heldRunner();
    const late = workspace.coordinator(held.prepare).prepare(asked);
    await held.begun(0);
    await workspace.setClock(66_000);
    const exhausted = { state: "unavailable", reason: "abandoned", isExhausted: true };
    expect(onlyResult(await failing.prepare(asked))).toEqual(exhausted);
    held.answer(0, answer);
    expect(onlyResult(await late)).toEqual({ state: "stale" });
    // The third failure is that this claim has ended.
    const left = { claimed: false, until: null, failures: 3, reason: "abandoned", retry: null };
    expect(await workspace.attempts()).toEqual([left]);
    await workspace.setClock(100_000_000);
    const { prepare, requests } = runner();
    expect(onlyResult(await workspace.coordinator(prepare).prepare(asked))).toEqual(exhausted);
    expect(requests).toEqual([]);
  });

  it("counts every failure that can pass", async () => {
    const workspace = await workspaceOf();
    const reasons = ["failed", "timeout", "out_of_memory", "exited", "malformed_answer"] as const;
    await createTasks(workspace, reasons);
    const { prepare } = runner(({ name }) => failed(name as UnavailableReason));
    const { snapshotId } = await workspace.pending();
    const selection = await workspace.coordinator(prepare).prepare({ snapshotId, tasks: "all" });
    const results = selection.state === "selected" ? selection.members.map(({ result }) => result) : [];
    expect(results).toHaveLength(reasons.length);
    for (const reason of reasons) {
      expect(results).toContainEqual({ ...failed(reason), retryAt: start + 1_000, isExhausted: false });
    }
  });

  it("takes no product that its digest, driver or ABI does not fit, and blames no author for it", async () => {
    const workspace = await workspaceOf();
    const { digest, driver, abi } = await createTasks(workspace, ["digest", "driver", "abi"]);
    const model = { model: "a/b" };
    const { prepare } = runner(request => {
      switch (request.name) {
        case "digest":
          return { ...productOf(request), digest: productOf(request, "other").digest };
        case "abi":
          return productOf({ ...request, abi: "typescript-0" });
        default: {
          const artifact = { version: 1, payload: { instructions: "Read", ...model } };
          const contract = parsedContract;
          const product = { abi: request.abi, driver: "inference", contract, options: model, artifact } as const;
          return { state: "prepared", ...encodeProduct(product, maxProductBytes) };
        }
      }
    });
    const coordinator = workspace.coordinator(prepare);
    for (const task of [digest, driver, abi]) {
      expect(onlyResult(await coordinator.prepare(await workspace.pending(task?.taskId))), task?.taskId).toEqual({
        ...failed("malformed_answer"),
        retryAt: start + 1_000,
        isExhausted: false,
      });
    }
    expect(await workspace.outcomes()).toEqual([]);
  });

  it("rejects a stored diagnostic that is none, or that is of another task", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const { prepare } = runner(refusalOf);
    const coordinator = workspace.coordinator(prepare);
    expect(onlyResult(await coordinator.prepare(asked))).toMatchObject({ state: "refused" });
    const ofAnother = refusalOf({ taskId: id("another") } as PreparationRequest).diagnostic;
    for (const stored of [{}, ofAnother]) {
      await workspace.pool.query("UPDATE quasit_task_outcome SET diagnostic = $1", [
        Buffer.from(JSON.stringify(stored)),
      ]);
      await expect(coordinator.prepare(asked)).rejects.toThrow("A saved diagnostic cannot be read");
    }
  });

  it("is not allowed again while an attempt has it", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const { prepare, begun, answer } = heldRunner();
    const coordinator = workspace.coordinator(prepare);
    const preparing = coordinator.prepare(asked);
    const request = await begun(0);
    const before = await workspace.attempts();
    expect(await coordinator.allowAgain(asked.snapshotId, request.taskId)).toBe(false);
    expect(await workspace.attempts()).toEqual(before);
    answer(0, productOf(request));
    expect(onlyResult(await preparing)).toMatchObject({ state: "prepared" });
  });

  it("tells a version that was removed after its claim from one that is lost", async () => {
    const workspace = await workspaceOf();
    const { pool } = workspace;
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    const asked = await workspace.pending(a?.taskId);
    const { prepare, requests } = runner();
    const losing = (remove: () => Promise<void>) =>
      workspace.coordinator(prepare, {
        reads: {
          query: async (text, values) => {
            if (text.startsWith("SELECT octet_length")) {
              expect(await workspace.attempts()).toMatchObject([{ claimed: true }]);
              await remove();
            }
            return pool.query(text, values);
          },
        },
      });
    const lost = losing(async () => {
      // As after a part of the database was lost, since the table itself refuses it.
      const damager = await pool.connect();
      await damager.query("SET session_replication_role = replica");
      await damager.query("DELETE FROM quasit_task_attempt");
      await damager.query("DELETE FROM quasit_task_version WHERE id = $1", [a?.versionId]);
      damager.release(true);
    });
    expect(onlyResult(await lost.prepare(asked))).toEqual({ state: "damaged" });

    const removed = losing(async () => {
      await pool.query("DELETE FROM quasit_snapshot_task WHERE version_id = $1", [b?.versionId]);
      await pool.query("DELETE FROM quasit_task_version WHERE id = $1", [b?.versionId]);
    });
    expect(onlyResult(await removed.prepare({ ...asked, tasks: [id(b?.taskId ?? "")] }))).toEqual({ state: "stale" });
    expect(requests).toEqual([]);
  });

  it("stores nothing for a version that was changed while it was prepared", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const { prepare, begun, answer } = heldRunner();
    const preparing = workspace.coordinator(prepare).prepare(await workspace.pending(a?.taskId));
    const request = await begun(0);
    await workspace.pool.query("UPDATE quasit_task_version SET authored_digest = 'x'");
    answer(0, productOf(request));
    expect(onlyResult(await preparing)).toEqual({ state: "damaged" });
    expect(await workspace.outcomes()).toEqual([]);
  });

  it("goes by the snapshot that was selected, and names what it does not have", async () => {
    const workspace = await workspaceOf();
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    const earlier = await workspace.pending(a?.taskId, b?.taskId);
    await workspace.save({
      versions: [b],
      edits: [{ op: "deleteTask", taskId: b?.taskId, cases: [], confirm: true }],
    });
    const now = await workspace.pending(a?.taskId, b?.taskId);
    const { prepare } = runner();
    const coordinator = workspace.coordinator(prepare);
    expect(await coordinator.prepare(now)).toMatchObject({
      state: "selected",
      members: [{ taskId: a?.taskId, versionId: a?.versionId, result: { state: "prepared" } }],
      missing: [b?.taskId],
    });
    expect(await coordinator.prepare({ ...earlier, tasks: "all" })).toMatchObject({
      members: [{ result: { state: "prepared" } }, { result: { state: "prepared" } }],
      missing: [],
    });
    expect(await coordinator.prepare({ snapshotId: "gone", tasks: "all" })).toEqual({ state: "stale" });
    expect(await coordinator.prepare({ ...now, tasks: [] })).toEqual({ state: "selected", members: [], missing: [] });
  });

  it("uses a product again when only a case or a caller changed, and gives no draft a verdict", async () => {
    const workspace = await workspaceOf();
    const { pool } = workspace;
    const { a } = await createTasks(workspace, ["a"]);
    const { prepare, requests, begun, answer } = heldRunner();
    const coordinator = workspace.coordinator(prepare);
    const early = coordinator.prepare(await workspace.pending(a?.taskId));
    const request = await begun(0);
    await workspace.save({
      reads: [a],
      edits: [
        { op: "createCase", taskId: a?.taskId, name: "one", inputText: "{}" },
        createTask("caller", "// calls\n", [{ alias: "callee", select: "a" }]),
      ],
    });
    const heads = await workspace.seen();
    const check = await pendingCheck(pool);
    answer(0, productOf(request));
    const result = onlyResult(await early);
    expect(result).toMatchObject({ state: "prepared" });
    expect(onlyResult(await coordinator.prepare(await workspace.pending(a?.taskId)))).toEqual(result);
    expect(requests).toHaveLength(1);
    expect(await workspace.seen()).toEqual(heads);
    expect(await pendingCheck(pool)).toEqual(check);
    // That of the empty installation alone.
    expect((await pool.query("SELECT FROM quasit_validation")).rowCount).toBe(1);
  });

  it("does not bring back a version that was removed meanwhile, and keeps one that a snapshot still has", async () => {
    const workspace = await workspaceOf();
    const { pool } = workspace;
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    const { prepare, begun, answer } = heldRunner();
    const coordinator = workspace.coordinator(prepare);
    const asked = await workspace.pending(a?.taskId);
    await workspace.save({
      versions: [a],
      edits: [{ op: "deleteTask", taskId: a?.taskId, cases: [], confirm: true }],
    });
    const removed = coordinator.prepare(asked);
    const request = await begun(0);
    await pool.query("DELETE FROM quasit_snapshot WHERE id = $1", [asked.snapshotId]);
    await pool.query("DELETE FROM quasit_task_version WHERE id = $1", [a?.versionId]);
    answer(0, productOf(request));
    expect(onlyResult(await removed)).toEqual({ state: "stale" });
    expect([await workspace.outcomes(), await workspace.attempts()]).toEqual([[], []]);

    const kept = await workspace.pending(b?.taskId);
    const retained = coordinator.prepare(kept);
    const second = await begun(1);
    await workspace.save({
      versions: [b],
      edits: [{ op: "deleteTask", taskId: b?.taskId, cases: [], confirm: true }],
    });
    answer(1, productOf(second));
    expect(onlyResult(await retained)).toMatchObject({ state: "prepared" });
    expect((await readProduct(pool, second))?.artifact.payload).toEqual({ source: "export default () => 1;\n" });
  });

  it("holds no transaction while a version is prepared, so that saves and other work go on", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const { prepare, begun, answer } = heldRunner();
    const preparing = workspace.coordinator(prepare).prepare(await workspace.pending(a?.taskId));
    const request = await begun(0);
    expect(await openTransactions(databaseName)).toBe(0);
    completed(await saveDraft(workspace.saving, await workspace.command({ edits: [createTask("b")] })));
    await workspace.stores.decide(({ db }) => applyDraftSchema(db));
    await workspace.stores.lockedKeyValues.get("n", "k");
    answer(0, productOf(request));
    expect(onlyResult(await preparing)).toMatchObject({ state: "prepared" });
  });

  it("tells damage from a mistake, reads no case and goes on with the other tasks", async () => {
    const workspace = await workspaceOf();
    const { pool } = workspace;
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    const asked = await workspace.pending(a?.taskId, b?.taskId);
    // A case under the ID of the task.
    await pool.query("INSERT INTO quasit_case_version VALUES ('c-v1', $1, $1, 'broken', 'x')", [a?.taskId]);
    await pool.query("INSERT INTO quasit_snapshot_case VALUES ($1, $2, $2, 'c-v1')", [asked.snapshotId, a?.taskId]);
    const sent: string[] = [];
    const saving = throughDecisions(workspace.saving, (send, text, values) => {
      sent.push(text);
      return send(text, values);
    });
    const reads = {
      query: (text: string, values?: unknown[]) => {
        sent.push(text);
        return pool.query(text, values);
      },
    };
    const { prepare } = runner(request => (request.taskId === a?.taskId ? refusalOf(request) : productOf(request)));
    const { diagnostic } = refusalOf({ taskId: id(a?.taskId ?? "") } as PreparationRequest);
    const coordinator = workspace.coordinator(prepare, { saving, reads });
    const byTask = async () => {
      const selection = await coordinator.prepare(asked);
      const members = selection.state === "selected" ? selection.members : [];
      return [a, b].map(task => members.find(({ taskId }) => taskId === task?.taskId)?.result);
    };
    expect(await byTask()).toMatchObject([{ state: "refused", diagnostic }, { state: "prepared" }]);
    expect(await byTask()).toMatchObject([{ state: "refused", diagnostic }, { state: "prepared" }]);
    expect(sent.filter(text => text.includes("_case"))).toEqual([]);

    await pool.query("UPDATE quasit_task_version SET driver = 'python' WHERE id = $1", [a?.versionId]);
    expect(await byTask()).toMatchObject([{ state: "damaged" }, { state: "prepared" }]);
    await pool.query("UPDATE quasit_task_version SET driver = 'typescript', authored_digest = 'x' WHERE id = $1", [
      a?.versionId,
    ]);
    expect(await byTask()).toMatchObject([{ state: "damaged" }, { state: "prepared" }]);
    // As after a part of the database was lost, since the table itself refuses it.
    const damager = await pool.connect();
    await damager.query("SET session_replication_role = replica");
    await damager.query("DELETE FROM quasit_task_version WHERE id = $1", [a?.versionId]);
    damager.release(true);
    expect(await byTask()).toMatchObject([{ state: "damaged" }, { state: "prepared" }]);
  });

  it("prepares a version anew for another ABI, and keeps what the first one has", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const { prepare, requests } = runner();
    await workspace.coordinator(prepare).prepare(asked);
    const [first] = await workspace.outcomes();
    const later = workspace.coordinator(prepare, { abis: { typescript: "typescript-3" } });
    expect(onlyResult(await later.prepare(asked))).toMatchObject({ state: "prepared" });
    expect(requests.map(({ abi }) => abi)).toEqual(["typescript-2", "typescript-3"]);
    const outcomes = await workspace.outcomes();
    expect(outcomes).toHaveLength(2);
    expect(outcomes).toContainEqual(first);
  });
});
