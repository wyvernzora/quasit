import type { CaseVersion, SavedTarget, SaveRequest } from "@quasit/api/internal";

import { failedPrecondition, inTurn, isOutrun, saveToDraft } from "../draft/save.js";
import { writeFailure } from "../draft/words.js";
import { reachedFrom } from "../saved/links.js";
import { draft, type Members } from "../saved/members.js";
import { isDraftShown } from "../saved/pending.js";
import { refreshWorkspace } from "../saved/workspace.js";
import { linkedNow } from "../tasks/linked.js";
import { targetName } from "../tasks/saved.js";

import type { MadeAnswer, MadeCase } from "./made.js";

/** The command that saves what is done to the cases of a task. */
export const saveAction = (taskId: string) => "cases/" + taskId;

/** What such a save may have done, where nobody knows. */
export const changeText = "the change to the cases of this task was saved";

type Edits = Pick<SaveRequest, "edits" | "versions">;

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
      return saveToDraft(action, editsOf(value));
    });
    return settled?.state === "refused" ? { refusal: refusalText(settled.error) } : settled && "saved";
  } catch (error) {
    return { refusal: refusalText(error) };
  }
}

/** What gave an answer: a task by its ID, or the tool that the task can call now under the name that the run told. */
function targetOf({ taskId, name }: MadeAnswer, ownerId: string, tasks: Members["tasks"]): SavedTarget {
  const targets = reachedFrom(tasks, ownerId).flatMap(({ tools }) => tools.map(({ target }) => target));
  const linked = { ...linkedNow(), tasks };
  const found = targets.find(target =>
    taskId === undefined
      ? target.kind !== "task" && targetName(target, linked) === name
      : target.id === taskId && tasks.has(taskId),
  );
  if (!found) {
    throw new NotSent("Nothing was saved: the task cannot call " + name + " any more, which the case answers for.");
  }
  return found;
}

/** Save a new case of a task. */
export const createCase = (taskId: string, name: string, { answers, ...texts }: MadeCase) =>
  save(taskId, ({ tasks }) => {
    const fixtures = answers.map(answer => ({
      ...{ kind: "recorded" as const, target: targetOf(answer, taskId, tasks) },
      ...{ inputText: answer.inputText, outputText: answer.outputText },
    }));
    return { edits: [{ op: "createCase", taskId, name, ...texts, fixtures }], versions: [] };
  });

/** Edit one case, as long as it is still the version that the user saw. */
const editCase = ({ taskId, caseId, versionId }: CaseVersion, edit: Edits["edits"][number]) =>
  save(taskId, () => ({ edits: [edit], versions: [{ caseId, versionId }] }));

export const renameCase = (seen: CaseVersion, name: string) =>
  editCase(seen, { op: "renameCase", caseId: seen.caseId, name });

export const deleteCase = (seen: CaseVersion) =>
  editCase(seen, { op: "deleteCase", caseId: seen.caseId, confirm: true });
