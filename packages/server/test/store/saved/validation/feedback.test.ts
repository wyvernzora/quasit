import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { readFeedback, replaceFeedback, reportBytes } from "../../../../src/store/saved/validation/feedback.js";
import { decisions } from "../../../support/durable/decisions.js";
import { createTasks } from "../../../support/durable/saves.js";
import { checkingWorkspace } from "../../../support/saved/checking.js";
import { withPostgres } from "../../../support/store/database.js";

withPostgres("the stored feedback on a draft", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** The pool of an installation whose draft has these bytes as its feedback. */
  async function stored(report: Uint8Array) {
    const workspace = await checkingWorkspace(url(), opening);
    await createTasks(workspace, ["a"]);
    const pending = await workspace.pendingCheck();
    if (!pending) {
      throw new Error("No check is asked for");
    }
    await replaceFeedback(workspace.pool, { ...pending, attemptId: "attempt" }, report);
    return workspace.pool;
  }

  it("is none in a form that is not known", async () => {
    const report = { tasks: [], cases: [], workspace: { findings: [], omitted: 0 } };
    const pool = await stored(reportBytes(report));
    expect(await readFeedback(pool)).toMatchObject({ report });
    for (const other of [report, { form: 2, report }, null]) {
      await pool.query("UPDATE quasit_draft_feedback SET report = $1", [Buffer.from(JSON.stringify(other))]);
      expect(await readFeedback(pool)).toBeUndefined();
    }
  });

  it("quotes nothing of itself where it cannot be read", async () => {
    const failure = await readFeedback(await stored(Buffer.from("hunter2 is no JSON"))).then(
      () => undefined,
      (error: unknown) => error as Error,
    );
    expect(failure?.stack).not.toContain("hunter2");
    expect(failure?.cause).toBeUndefined();
    expect(failure).toMatchObject({ code: codes.internal, message: "The stored feedback on the draft cannot be read" });
  });
});
