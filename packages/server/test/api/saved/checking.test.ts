import { expect, it, vi } from "vitest";

import { checkDraft, checkTest, readDraftCheck, readWorkspace, type SavedCheckReport } from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { apiWorkspace, refusalOf, there } from "../../support/saved/api.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { selectedCase } from "../../support/saved/examples.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const plain = (name: string, value = "{}") => createTask(name, `export default () => (${value});\n`);

const verdicts = ({ tasks }: SavedCheckReport) =>
  Object.fromEntries(tasks.map(({ taskId, verdict }) => [taskId, verdict]));

withPostgres("the checks of the saved draft", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("tells what was found of a part of the draft as that, and checks the whole of what is named", async () => {
    const { via, viaOf, services, save, settled } = await apiWorkspace(url(), opening);
    const wake = () => {
      services.saving.onSaved();
      return settled();
    };
    const first = completed(
      await save({
        edits: [
          plain("fine"),
          plain("broken", "1"),
          { op: "createCase", taskName: "broken", name: "one", inputText: "{}" },
        ],
      }),
    ).result;
    const [fine = "", broken = ""] = ["fine", "broken"].map(
      name => first.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.taskId ?? "",
    );
    await wake();
    const second = completed(
      await save({
        versions: first.tasks
          .filter(({ taskId }) => taskId === fine)
          .map(({ taskId, versionId }) => ({ taskId, versionId })),
        edits: [{ op: "editTask", taskId: fine, description: "Another one" }],
      }),
    ).result;
    const part = { snapshotId: second.draftId, draftSeq: "2", isOfAllTasks: false, changed: [fine], callers: [] };
    const waiting = await readDraftCheck({ via });
    expect(waiting).toMatchObject({ pending: part, last: { isCurrent: false, scope: { snapshotId: first.draftId } } });
    expect(verdicts(there(waiting.last).report)).toEqual({ [fine]: "valid", [broken]: "invalid" });

    await wake();
    const { heads } = await readWorkspace({ via });
    const { last, ...told } = await readDraftCheck({ via });
    expect(told).toEqual({ heads });
    expect(last).toMatchObject({ scope: part, isCurrent: true, report: { cases: [] } });
    expect(verdicts(there(last).report)).toEqual({ [fine]: "valid" });

    // The first draft was replaced, and is what is checked all the same.
    for (const snapshotId of [second.draftId, first.draftId]) {
      const whole = await checkDraft({ snapshotId }, { via });
      expect(whole).toMatchObject({ state: "checked", heads, snapshotId, scope: { isWhole: true } });
      expect(verdicts(whole.report)).toEqual({ [fine]: "valid", [broken]: "invalid" });
      expect(whole.report.cases.map(({ caseId }) => caseId)).toEqual([first.cases[0]?.caseId]);
    }
    const changed = { state: "unavailable", reason: "context_changed" } as const;
    const meanwhile = await viaOf({ checks: { check: () => Promise.resolve(changed) } });
    for (const [snapshotId, by] of [
      ["gone", via],
      [first.draftId, meanwhile],
    ] as const) {
      const refused = await refusalOf(checkDraft({ snapshotId }, { via: by }));
      expect(refused).toEqual({ status: 409, code: "conflict", reason: "stale", heads });
    }
  });

  it("checks one test by itself, and gives what its start needs where nothing stands against it", async () => {
    const { via } = await apiWorkspace(url(), opening, selectedCase.given);
    const { heads } = selectedCase.given;
    const { taskId } = selectedCase.request.test;
    const asked = { snapshotId: "d43", root: taskId, may: { live: [], modelGrants: [] }, given: { caseId: "c4" } };
    const usable = await checkTest(asked, { via });
    // The task that is broken in the same draft has nothing to do with it.
    expect(usable).toMatchObject({
      ...{ state: "checked", heads, snapshotId: "d43", scope: { isWhole: false, root: taskId, caseId: "c4" } },
      report: { tasks: [{ taskId, verdict: "valid" }], cases: [{ caseId: "c4", findings: [] }] },
      validation: { validationId: expect.any(String) as string, expiresAt: expect.any(Number) as number },
    });
    const broken = await checkTest({ ...asked, root: "t2", given: { input: {}, answers: [] } }, { via });
    expect(broken).toMatchObject({ scope: { root: "t2" }, report: { cases: [] } });
    expect(broken).not.toHaveProperty("validation");
    expect(verdicts(broken.report)).toEqual({ t2: "invalid" });
    await expect(checkTest({ ...asked, given: { caseId: "c1" } }, { via })).rejects.toMatchObject({ status: 404 });
  });
});
