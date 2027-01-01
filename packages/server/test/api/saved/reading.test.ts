import { expect, it } from "vitest";

import { listActivations, readSelection, readWorkspace } from "@quasit/api/internal";

import { pendingCheck, removeCheck } from "../../../src/store/saved/draft/check.js";
import { replaceFeedback } from "../../../src/store/saved/validation/feedback.js";
import { apiWorkspace, there } from "../../support/saved/api.js";
import { coherentRead } from "../../support/saved/examples.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask, createTasks } from "../../support/durable/saves.js";
import { withPostgres } from "../../support/store/database.js";

const nothing = { taskIds: [], caseIds: [], names: [] };

withPostgres("the reads of the saved workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("answers the heads, the members and the absent names of one draft as they were written", async () => {
    const { given, request, expected } = coherentRead;
    const { via } = await apiWorkspace(url(), opening, given);
    const { heads, capabilities, draftCheck } = await readWorkspace({ via });
    expect({ heads, capabilities, draftCheck }).toEqual({
      heads: given.heads,
      capabilities: { save: true, check: true },
      draftCheck: "unchecked",
    });
    const read = await readSelection(
      { ...request, taskIds: ["t1", "gone"], caseIds: ["c1"], names: ["greet", "farewell"] },
      { via },
    );
    expect(read).toEqual({
      ...expected,
      requestWindow: expect.stringMatching(/^1\.1\.\d+\.[\w-]{43}$/) as string,
      snapshotId: "d41",
      tasks: expected.tasks.map(task => ({ ...task, tools: [] })),
    });
  });

  it("says how far the check of the present draft has come, and of no other", async () => {
    const { via, save, pool } = await apiWorkspace(url(), opening);
    await save({ edits: [createTask("one")] });
    const told = async () => (await readWorkspace({ via })).draftCheck;
    const asked = there(await pendingCheck(pool));
    const pending = await told();
    // What a check goes by can change under way, and the same one is then tried again.
    await pool.query("UPDATE quasit_draft_check SET context_id = repeat('0', length(context_id))");
    const inAnotherContext = await told();
    await pool.query("UPDATE quasit_draft_check SET draft_seq = draft_seq + 1");
    const ofAnother = await told();
    await removeCheck(pool);
    // Cut off, since only the form of a report matters here and not what it found.
    await replaceFeedback(pool, { ...asked, attemptId: "attempt" }, Buffer.from('{"form":1,"report":{'));
    const checked = await told();
    await pool.query("UPDATE quasit_draft_feedback SET report = $1", [Buffer.from('{"form":2,"report":{}}')]);
    expect([pending, inAnotherContext]).toEqual(["pending", "pending"]);
    expect([ofAnother, checked, await told()]).toEqual(["unchecked", "checked", "unchecked"]);
  });

  it("lists a set in pages, which end with the draft that they are of", async () => {
    const { via, save } = await apiWorkspace(url(), opening);
    await save({ edits: Array.from({ length: 200 }, (_, at) => createTask(`a${String(at)}`)) });
    await save({ edits: Array.from({ length: 200 }, (_, at) => createTask(`b${String(at)}`)) });
    await save({
      edits: [
        ...Array.from({ length: 150 }, (_, at) => createTask(`c${String(at)}`)),
        { op: "createCase", taskName: "c0", name: "one", inputText: "{}" },
      ],
    });
    const first = await readSelection({ ...nothing, list: {} }, { via });
    const after = there(first.list?.next);
    expect([first.list?.cases, first.list?.tasks.length]).toEqual([[expect.objectContaining({ name: "one" })], 499]);
    const second = await readSelection({ ...nothing, list: { after } }, { via });
    const listed = [first, second].flatMap(({ list }) => [
      ...there(list).cases.map(({ caseId }) => caseId),
      ...there(list).tasks.map(({ taskId }) => taskId),
    ]);
    expect([listed.length, new Set(listed).size, second.list?.next]).toEqual([551, 551, undefined]);
    await save({ edits: [createTask("later")] });
    await expect(readSelection({ ...nothing, list: { after } }, { via })).rejects.toMatchObject({
      status: 409,
      body: { code: "conflict", reason: "stale", heads: { draftSeq: "4" } },
    });
  });

  it("reads what an earlier activation made live, which the history lists from the newest", async () => {
    const workspace = await apiWorkspace(url(), opening);
    const { via, publish } = workspace;
    const { first } = await createTasks(workspace, ["first"]);
    await publish();
    await createTasks(workspace, ["second"]);
    for (let published = 0; published < 50; published += 1) {
      await publish();
    }
    const newest = await listActivations({}, { via });
    const { heads } = await readWorkspace({ via });
    expect([newest.activations.length, newest.activations[0]?.activationId]).toEqual([50, heads.liveId]);
    const { activations, next } = await listActivations({ after: there(newest.next) }, { via });
    expect([activations.map(({ operation, message }) => [operation, message]), next]).toEqual([
      [
        ["publication", ""],
        ["start", undefined],
      ],
      undefined,
    ]);
    const { activationId } = there(activations[0]);
    const { tasks, absentNames } = await readSelection(
      { ...nothing, activationId, taskIds: [there(first).taskId], names: ["second"] },
      { via },
    );
    expect([tasks.map(({ name }) => name), absentNames]).toEqual([["first"], ["second"]]);
    await expect(listActivations({ after: "gone" }, { via })).rejects.toMatchObject({ status: 404 });
    await expect(readSelection({ ...nothing, activationId: "gone" }, { via })).rejects.toMatchObject({ status: 404 });
  });
});
