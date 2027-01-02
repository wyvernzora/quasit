import type { CaseVersion, SaveRequest } from "@quasit/api/internal";

import { failedPrecondition, inTurn, isOutrun, saveToDraft } from "../draft/save.js";
import { writeFailure } from "../draft/words.js";
import { reachedFrom } from "../saved/links.js";
import { draft, type Members } from "../saved/members.js";
import { isDraftShown } from "../saved/pending.js";
import { settings } from "../saved/settings.js";
import { refreshWorkspace } from "../saved/workspace.js";
import { targetName } from "../tasks/saved.js";

import type { MadeAnswer, MadeCase } from "./made.js";

/** The command that saves what is done to the cases of a task. */
export const saveAction = (taskId: string) => "cases/" + taskId;

/** What such a save may have done, where nobody knows. */
export const changeText = "the change to the cases of this task was saved";

type Edits = Pick<SaveRequest, "edits" | "versions" | "reads">;

/** What came of a save, which is nothing where nobody knows. */
export type Ending = "saved" | { readonly refusal: string } | undefined;

/** Why an edit is not even sent. */
class NotSent extends Error {}

function refusalText(error: unknown) {
  if (error instanceof NotSent) {
    return error.message;
  }
  if (failedPrecondition(error) === "absentCaseName") {
    return "The task has a case with that name already.";
  }
  return isOutrun(error) ? "The case or its task was changed meanwhile, so nothing was saved." : writeFailure(error);
}

/** Save what is made up of the draft as it is when its turn comes. */
async function save(taskId: string, editsOf: (now: Members) => Edits): Promise<Ending> {
  const action = saveAction(taskId);
  try {
    const settled = await inTurn(action, async () => {
      await refreshWorkspace();
      const isShown = await isDraftShown();
      const { value } = draft.snapshot();
      if (!isShown || !value) {
        throw new NotSent("The draft could not be read, so nothing was saved.");
      }
      return saveToDraft(action, { ...editsOf(value), absentNames: [] });
    });
    return settled?.state === "refused" ? { refusal: refusalText(settled.error) } : settled && "saved";
  } catch (error) {
    return { refusal: refusalText(error) };
  }
}

/** The name that what gave an answer has now. Without one the answer would stand in for something else, or nothing. */
function selectOf({ taskId, name }: MadeAnswer, ownerId: string, tasks: Members["tasks"]) {
  const linked = { tasks, connections: settings.snapshot().value?.connections };
  const links = reachedFrom(tasks, ownerId).flatMap(({ tools }) => tools.map(({ link }) => link));
  const called = links.find(link =>
    taskId === undefined
      ? !["task", "unresolved"].includes(link.target.kind) && targetName(link, linked) === name
      : link.target.id === taskId && tasks.has(taskId),
  );
  if (!called) {
    throw new NotSent("Nothing was saved: the task cannot call " + name + " any more, which the case answers for.");
  }
  return targetName(called, linked);
}

/** Save a new case of a task. Each answer is for what gave it, whatever name that has by now. */
export const createCase = (taskId: string, name: string, { answers, ...texts }: MadeCase) =>
  save(taskId, ({ tasks }) => {
    const fixtures = answers.map(answer => ({
      ...{ kind: "recorded" as const, select: selectOf(answer, taskId, tasks) },
      ...{ inputText: answer.inputText, outputText: answer.outputText },
    }));
    const chosen = new Set([taskId, ...answers.flatMap(answer => answer.taskId ?? [])]);
    const reads = [...chosen]
      .flatMap(id => tasks.get(id) ?? [])
      .map(task => ({ taskId: task.taskId, versionId: task.versionId }));
    return { edits: [{ op: "createCase", taskId, name, ...texts, fixtures }], versions: [], reads };
  });

/** Edit one case, as long as it is still the version that the user saw. */
const editCase = ({ taskId, caseId, versionId }: CaseVersion, edit: Edits["edits"][number]) =>
  save(taskId, () => ({ edits: [edit], versions: [{ caseId, versionId }], reads: [] }));

export const renameCase = (seen: CaseVersion, name: string) =>
  editCase(seen, { op: "renameCase", caseId: seen.caseId, name });

export const deleteCase = (seen: CaseVersion) =>
  editCase(seen, { op: "deleteCase", caseId: seen.caseId, confirm: true });
