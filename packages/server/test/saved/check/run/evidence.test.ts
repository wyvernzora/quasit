import { expect, it, test } from "vitest";

import type { CheckSubject } from "../../../../src/saved/check/subject.js";
import type { Digest } from "../../../../src/saved/identity/ids.js";
import { contextIdOf } from "../../../../src/saved/check/context.js";
import { type CheckEvidence, sealed, stillHolds } from "../../../../src/saved/check/run/evidence.js";
import { digestOfSubject } from "../../../../src/saved/check/run/subject.js";
import { readEvidence } from "../../../../src/store/saved/validation/evidence.js";
import { decisions } from "../../../support/durable/decisions.js";
import { createTasks } from "../../../support/durable/saves.js";
import { selectionOf } from "../../../support/saved/checking.js";
import { checker, checkWorkspace, plainEvidence, staying } from "../../../support/saved/checks.js";
import { start } from "../../../support/saved/preparations.js";
import { id } from "../../../support/saved/saving.js";
import { subjectParts, unasked } from "../../../support/saved/subjects.js";
import { withPostgres } from "../../../support/store/database.js";

const hourMs = 3_600_000;
const damaged = { message: "Stored evidence is not of what it is stored for" };

test("the digests in stored evidence are made as they always were", () => {
  const subject = { ...subjectParts({ kind: "test", root: id("a"), caseId: "case of a" }), contextId: "x1" };
  const context = {
    ...{ settings: { id: "s1", digest: "d1" }, builtins: [], connections: [] },
    generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" },
  };
  const evidence = sealed({
    ...{ subject, subjectDigest: digestOfSubject(subject), checkersVersion: 1, context },
    ...{ outstanding: [{ taskId: id("a"), ...unasked }], checkedAt: 1, expiresAt: 2 },
  });
  expect([evidence.subjectDigest, evidence.checksum]).toEqual([
    "800492600555afa6e6c4d10b0b59d0d85ba20b55844516ecfd2b435d3ec20923",
    "28c31762b717e33b6f198a17f4eceea2c4e3a05b799bdd46fb98b50c4979595a",
  ]);
});

withPostgres("the evidence of a check", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => checkWorkspace(url(), opening);

  /** Two reviews and a test of a draft with two tasks, each with nothing wrong. */
  async function validated() {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a", "b"]);
    const { draftId } = (await workspace.pool.query('SELECT draft_snapshot AS "draftId" FROM quasit_workspace'))
      .rows[0] as { draftId: string };
    const { selections } = workspace.checks(checker());
    const check = async (scope?: Parameters<typeof selectionOf>[2]) => {
      const result = await selections.check(selectionOf("ann", draftId, scope), staying());
      const validation = result.state === "checked" ? result.validation : undefined;
      if (!validation) {
        throw new Error(`No evidence: ${result.state}`);
      }
      return validation;
    };
    const read = (validationId: string, asked: Partial<Parameters<typeof readEvidence>[3]> = {}) =>
      readEvidence(workspace.pool, plainEvidence, validationId, {
        snapshotId: draftId,
        scope: { kind: "review" },
        ...asked,
      });
    const testScope = { kind: "test", root: id(a?.taskId ?? "") } as const;
    return {
      ...{ workspace, draftId, read, testScope },
      full: await check(),
      again: await check(),
      test: await check(testScope),
    };
  }

  it("with nothing wrong is evidence of its subject for an hour, and leaves nothing else behind", async () => {
    const { workspace, draftId, read, full, test, testScope } = await validated();
    expect(full).toEqual({ validationId: full.validationId, expiresAt: start + hourMs, outstanding: [] });
    expect(await read(full.validationId)).toMatchObject({
      subject: { attemptId: full.validationId, snapshotId: draftId, scope: { kind: "review" } },
      context: { settings: workspace.context().settings },
      checkedAt: start,
      expiresAt: start + hourMs,
    });
    expect(await read(test.validationId, { scope: testScope })).toMatchObject({ subject: { scope: testScope } });
    const stored = await workspace.evidence();
    expect(stored.map(({ scope }) => scope).sort()).toEqual(["full", "full", "test"]);
    expect(await workspace.pins()).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
    // It is no feedback on the draft, which still waits for its own check.
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId: draftId });
  });

  it("can be activated only as a whole one, and the empty one of the start proves nothing", async () => {
    const { workspace, read, full, again, test } = await validated();
    const { pool, bootstrapValidation } = workspace;
    const activate = (validationId: string) =>
      pool.query(
        `INSERT INTO quasit_activation (id, predecessor, snapshot_id, settings_id, validation_id)
         SELECT $1, live.seq, saved.snapshot_id, saved.settings_id, saved.id
         FROM quasit_validation AS saved, quasit_activation AS live WHERE saved.id = $1`,
        [validationId],
      );
    await expect(activate(test.validationId)).rejects.toMatchObject({ code: "23503" });
    expect((await activate(full.validationId)).rowCount).toBe(1);
    await expect(pool.query("DELETE FROM quasit_validation WHERE id = $1", [full.validationId])).rejects.toMatchObject({
      code: "23503",
    });
    expect(await read(bootstrapValidation)).toBeUndefined();
    const expiries = await workspace.rowsOf("SELECT id, expires_at::float8 AS until FROM quasit_validation");
    expect(new Map(expiries.map(({ id: validationId, until }) => [validationId, until]))).toEqual(
      new Map<string, number | null>([
        [bootstrapValidation, null],
        [full.validationId, full.expiresAt],
        [again.validationId, again.expiresAt],
        [test.validationId, test.expiresAt],
      ]),
    );
    expect(await read("unknown")).toBeUndefined();
    expect(await read(full.validationId)).toMatchObject({ expiresAt: full.expiresAt });
  });

  /** The stored review or test, and what puts other evidence in its place with a column that agrees with it. */
  async function stored(kind: "full" | "test") {
    const { workspace, read, testScope, ...validations } = await validated();
    const { pool } = workspace;
    const bytesOf = async (validationId: string) =>
      (
        (await pool.query("SELECT evidence FROM quasit_validation WHERE id = $1", [validationId])).rows as {
          evidence: Buffer;
        }[]
      )[0]?.evidence ?? Buffer.of();
    const { validationId } = validations[kind];
    const scope = kind === "test" ? testScope : ({ kind: "review" } as const);
    const own = await bytesOf(validationId);
    const write = (bytes: Uint8Array, expiresAt = validations[kind].expiresAt) =>
      pool.query("UPDATE quasit_validation SET evidence = $2, expires_at = $3 WHERE id = $1", [
        validationId,
        bytes,
        expiresAt,
      ]);
    return {
      ...{ workspace, validations, bytesOf, own, evidence: plainEvidence.decode(own), write },
      put: (evidence: CheckEvidence) => write(plainEvidence.encode(evidence), evidence.expiresAt),
      readOwn: (asked: Parameters<typeof read>[1] = {}) => read(validationId, { scope, ...asked }),
    };
  }

  type Alteration = (evidence: CheckEvidence) => Partial<CheckEvidence>;
  const changedTask =
    (changed: Partial<CheckSubject["tasks"][number]>): Alteration =>
    ({ subject }) => ({ subject: { ...subject, tasks: subject.tasks.map(task => ({ ...task, ...changed })) } });

  it.each<[string, Alteration]>([
    [
      "root",
      ({ subject }) => {
        const root = subject.tasks.find(({ name }) => name === "b")?.id ?? id("");
        return { subject: { ...subject, scope: { kind: "test", root } } };
      },
    ],
    ["snapshot", ({ subject }) => ({ subject: { ...subject, snapshotId: "other" } })],
    ["attempt", ({ subject }) => ({ subject: { ...subject, attemptId: "other" } })],
    ["context ID", ({ subject }) => ({ subject: { ...subject, contextId: "other" } })],
    ["digest of the members", ({ subject }) => ({ subject: { ...subject, membershipDigest: "other" as Digest } })],
    ["list of tasks", ({ subject }) => ({ subject: { ...subject, tasks: [] } })],
    ["product", changedTask({ product: "1".repeat(64) as Digest })],
    ["ABI", changedTask({ abi: "other" })],
    ["driver", changedTask({ driver: "inference" })],
    ["list of calls", changedTask({ calls: null })],
    ["digest of the subject", () => ({ subjectDigest: "1".repeat(64) as Digest })],
    ["version of the checkers", () => ({ checkersVersion: 2 })],
    [
      "settings version",
      ({ context }) => ({ context: { ...context, settings: { ...context.settings, id: "other" } } }),
    ],
    ["list of connections", ({ context }) => ({ context: { ...context, connections: [] } })],
    [
      "fixtures",
      ({ context }) => ({
        context: { ...context, test: { permissions: "1" as Digest, fixtures: "other" as Digest } },
      }),
    ],
    ["outstanding edge", () => ({ outstanding: [{ taskId: id("a"), ...unasked }] })],
    ["start", ({ checkedAt }) => ({ checkedAt: checkedAt + 1 })],
    ["expiry", ({ expiresAt }) => ({ expiresAt: expiresAt * 2 })],
    ["checksum", () => ({ checksum: "1".repeat(64) as Digest })],
  ])("is not read with another %s in its bytes", async (_, change) => {
    const { evidence, put, readOwn } = await stored("test");
    await put({ ...evidence, ...change(evidence) });
    await expect(readOwn()).rejects.toMatchObject(damaged);
    await put(evidence);
    expect(await readOwn()).toEqual(evidence);
  });

  it("is not read as another than its row and its reader say, though it is whole", async () => {
    const { validations, bytesOf, own, evidence, write, put, readOwn } = await stored("full");
    for (const { validationId } of [validations.again, validations.test]) {
      await write(await bytesOf(validationId));
      await expect(readOwn()).rejects.toMatchObject(damaged);
    }
    await put(sealed({ ...evidence, context: { ...evidence.context, connections: [] } }));
    await expect(readOwn()).rejects.toMatchObject(damaged);
    await write(own, evidence.expiresAt + 1);
    await expect(readOwn()).rejects.toMatchObject(damaged);
    await write(own);
    expect(await readOwn()).toEqual(evidence);
    await expect(readOwn({ snapshotId: "other" })).rejects.toMatchObject(damaged);
    await expect(readOwn({ scope: { kind: "test", root: id("a") } })).rejects.toMatchObject(damaged);
  });

  it("is held to what was asked for, whatever becomes of the question while it is read", async () => {
    const { validations, readOwn, workspace, evidence } = await stored("full");
    const asked = { snapshotId: "other", scope: { kind: "review" } as const };
    const reading = readEvidence(workspace.pool, plainEvidence, validations.full.validationId, asked);
    asked.snapshotId = evidence.subject.snapshotId;
    await expect(reading).rejects.toMatchObject(damaged);
    expect(await readOwn()).toEqual(evidence);
  });

  it("quotes nothing of itself where it cannot be read", async () => {
    const { write, readOwn } = await stored("full");
    for (const text of ["hunter2 is no JSON", '{"form":1,"subject":"hunter2"}', '{"form":2}']) {
      await write(Buffer.from(text));
      const failure = await readOwn().then(
        () => undefined,
        (error: unknown) => error as Error,
      );
      expect(failure).toMatchObject(damaged);
      expect(failure?.stack).not.toContain("hunter2");
      expect(failure?.cause).toBeUndefined();
    }
  });

  it("holds for a new decision only in its context, until its end and under the same checkers and ABIs", async () => {
    const { workspace, evidence, put, readOwn } = await stored("full");
    const context = workspace.context();
    expect(stillHolds(evidence, context, evidence.expiresAt - 1)).toBe(true);
    expect(stillHolds(evidence, context, evidence.expiresAt)).toBe(false);
    expect(stillHolds(evidence, { ...context, connections: [] }, start)).toBe(false);
    const [task, ...others] = evidence.subject.tasks;
    const released = { ...evidence.subject, tasks: task ? [{ ...task, abi: "typescript-1" }, ...others] : [] };
    expect(stillHolds({ ...evidence, subject: released }, context, start)).toBe(false);
    const subject = { ...evidence.subject, contextId: contextIdOf(context, 0) };
    const older = sealed({ ...evidence, subject, subjectDigest: digestOfSubject(subject), checkersVersion: 0 });
    await put(older);
    expect(await readOwn()).toEqual(older);
    expect(stillHolds(older, context, start)).toBe(false);
  });
});
