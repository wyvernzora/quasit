import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { expect, it, onTestFinished } from "vitest";

import { digestOf } from "../../../dist/durable/admission/catalog.js";
import { openSavedRun, sealSavedRun } from "../../../dist/durable/frames/saved-run/argument.js";
import { versionOf } from "../../../dist/durable/frames/seal.js";
import { sealedInputReader } from "../../../dist/durable/history/input.js";
import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import { sealRecord } from "../../../dist/durable/sealed-record.js";
import { SavedRunReader } from "../../../dist/saved/read/reader.js";
import { requestStart } from "../../../dist/saved/start/request.js";
import { admissionOf } from "../../../dist/store/saved/admitted/runs.js";
import { builtRing } from "../../support/durable/built-ring.js";
import { decisions } from "../../support/durable/decisions.js";
import { openSelectors } from "../../support/saved/sealed-runs.js";
import { startingWorkspace, type StartingWorkspace } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

const head = { kind: "run", version: versionOf("run"), path: "0" };
const limits = { maxConcurrent: 4, timeoutMs: 20_000 };

/** What `SavedRunReader` says of a task of a run that was queued. */
async function reading(url: string, { pool, taskOf }: StartingWorkspace) {
  const reads = await openSealedReads({ url });
  onTestFinished(() => reads.close());
  const reader = new SavedRunReader({
    admissionOf: runId => admissionOf(pool, runId),
    sealedInput: sealedInputReader(reads, limits),
    open: openSelectors,
    db: pool,
    limits,
  });
  const mayRead = () => Promise.resolve(true);
  return (runId: string, task = "greet") => reader.source({ runId, taskId: taskOf(task), mayRead });
}

withPostgres("the source of a run that was queued", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is proven by its own argument alone, whatever is wrong with another run", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { pool, requesting, taskOf, versions } = workspace;
    const source = await reading(url(), workspace);
    const start = async () => {
      const command = await workspace.command({ kind: "task", taskId: taskOf("greet"), input: { tone: "kind" } });
      const outcome = await requestStart(requesting, command);
      const id = outcome.state === "completed" ? outcome.result.runId : outcome.state;
      const { rows } = await pool.query("SELECT inputs FROM dbos.workflow_input WHERE workflow_uuid = $1", [id]);
      const [sealed = ""] = DBOSJSON.parse((rows as [{ inputs: string }])[0].inputs) as string[];
      return { id, sealed };
    };
    const healthy = await start();
    const { id, sealed } = await start();
    const body = await openSavedRun(id, sealed, builtRing);
    const written = (changed: object) =>
      sealRecord(
        JSON.stringify({ ...head, body: { ...body, ...changed } }),
        { lineage: id, ...head },
        { keys: builtRing, maxBytes: 1_000_000 },
      );
    const keep = async (text: string, digest = digestOf(text)) => {
      await pool.query("UPDATE dbos.workflow_input SET inputs = $2 WHERE workflow_uuid = $1", [
        id,
        DBOSJSON.stringify([text]),
      ]);
      await pool.query("UPDATE quasit_run_admission SET digest = $2 WHERE run_id = $1", [id, digest]);
    };
    const proven = { state: "proven", task: { selected: { version: versions.greet } } };
    const otherEpoch = { ...body, selectors: { ...body.selectors, epoch: "engine-of-another" } };
    const changedByte = sealed.replace(/.(?=.{8}$)/, one => (one === "A" ? "B" : "A"));
    const rows = {
      "with a changed byte": [changedByte, digestOf(sealed), { state: "damaged", damage: "digest_mismatch" }],
      // From here on the digest is changed too, so that only what is sealed can tell.
      "of another epoch": [
        await sealSavedRun(id, otherEpoch, builtRing),
        undefined,
        { state: "damaged", damage: "selector_mismatch", selector: "epoch" },
      ],
      "written by hand": [await written({}), undefined, proven],
      "with another member": [await written({ other: 1 }), undefined, { state: "damaged", damage: "unreadable" }],
    } as const;
    expect(await source(id)).toMatchObject(proven);
    const found: Record<string, unknown> = {};
    for (const [name, [text, digest]] of Object.entries(rows)) {
      await keep(text, digest);
      found[name] = await source(id);
      expect(await source(healthy.id), name).toMatchObject(proven);
    }
    expect(found).toMatchObject(Object.fromEntries(Object.entries(rows).map(([name, [, , answer]]) => [name, answer])));
  });

  it("is proven for a test by the names that its own check knew", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { admit, prepared, versions } = workspace;
    const run = await prepared(await provenTest(workspace));
    expect(await admit(run)).toEqual({ state: "admitted" });
    const source = await reading(url(), workspace);
    expect(await source(run.admission.id, "timed")).toMatchObject({
      ...{ state: "proven", task: { selected: { version: versions.timed } } },
    });
  });
});
