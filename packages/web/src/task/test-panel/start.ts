import { checkTest } from "@quasit/api/internal";

import { via } from "../../api/client.js";
import { checkWhole } from "../../draft/findings.js";
import { unsavedTask } from "../../draft/session.js";
import { commandOf, startRun } from "../../saved/command.js";
import { draft } from "../../saved/members.js";
import { flush, isDraftShown, isPending, pendingPlaces } from "../../saved/pending.js";
import { settings } from "../../saved/settings.js";
import { refreshWorkspace, workspace } from "../../saved/workspace.js";
import { entryOf, type Linked } from "../../tasks/saved.js";
import { toolList } from "../grant-tool/tools.js";

import { callPaths } from "./call-paths.js";
import { foundText, isOutdated, refusalText } from "./obstacles.js";
import { testPlan, type Typed } from "./run.js";
import { addTest, testsOf, updateTests } from "./store.js";

/** The command of a start, for when nobody knows what came of it. */
export const startAction = (taskId: string) => "test/" + taskId;

/** How often a test is checked that changes while it is. */
const mostChecks = 5;

const linkedNow = (): Linked => ({
  tasks: draft.snapshot().value?.tasks ?? new Map<never, never>(),
  connections: settings.snapshot().value?.connections,
});

/** The test as the panel shows it now, of the task as the draft has it, or nothing while the draft does not have it. */
function testNow(taskId: string, typed: Typed) {
  const { snapshotId } = draft.snapshot().value ?? {};
  const linked = linkedNow();
  const task = linked.tasks.get(taskId);
  if (snapshotId === undefined || !task) {
    return undefined;
  }
  const entries = [...linked.tasks.values()].map(each => entryOf(each, linked));
  const { rows } = callPaths(task, { linked, entries, tools: toolList.snapshot().value, unbuilt: [] });
  const plan = testPlan({ task, rows, typed, errors: 0, isStarting: false });
  return { snapshotId, versionId: task.versionId, plan };
}

type Now = NonNullable<ReturnType<typeof testNow>>;

/**
 * All that the user was shown of a test and agreed to: the draft that it is of, what is sent, and what of that writes.
 * One is only started while all of it is as it was when it was checked.
 */
const shownOf = ({ snapshotId, plan: { asked, writes } }: Now) =>
  JSON.stringify([snapshotId, asked, writes.map(({ id }) => id)]);

export interface Pressed {
  readonly taskId: string;
  /** What is typed at the moment that it is called. */
  readonly typed: () => Typed;
  /** The targets that the button said would write for real. */
  readonly writes: ReadonlySet<string>;
}

/** Why the button has to be pressed again. */
class NotStarted extends Error {}

/** Throws where what is typed now is no test that the button was pressed for. */
function requireAllowed({ plan: { offers, writes, note, asked } }: Now, pressed: ReadonlySet<string>) {
  const unasked = offers.filter(({ isAllowed }) => !isAllowed).map(({ task }) => task.name);
  if (unasked.length > 0) {
    throw new NotStarted(
      "Nothing was started: allow the model for " + unasked.join(", ") + ". Each edit of a task asks again.",
    );
  }
  const armed = writes.filter(({ id }) => !pressed.has(id)).map(({ node }) => node.target);
  if (armed.length > 0) {
    throw new NotStarted(
      "Nothing was started: " + armed.join(", ") + " would write for real by now. Run it again for that.",
    );
  }
  if (!asked) {
    throw new NotStarted("Nothing was started. " + note);
  }
  return asked;
}

/** What is not saved, in any task, as the test can call each of them. */
const unsavedText = () =>
  pendingPlaces()
    .map(place => {
      const name = unsavedTask(place.replace("task/", ""))?.name ?? place;
      const isUnknown = commandOf(place).state() === "unknown";
      return isUnknown ? "it is not known whether " + name + " is saved" : name + " is not saved";
    })
    .join(", ");

/** Save what is typed, and have `draft` show the draft as it is from then on. */
async function saveAndRead() {
  if (!(await flush())) {
    throw new NotStarted("Nothing was started: " + unsavedText() + ".");
  }
  await refreshWorkspace();
  if (!(await isDraftShown())) {
    throw new NotStarted("Nothing was started, since the draft could not be read.");
  }
}

/** Save what is typed, and answer the test that the panel holds then. */
async function savedTest({ taskId, typed, writes }: Pressed) {
  await saveAndRead();
  const now = testNow(taskId, typed());
  if (!now) {
    throw new NotStarted("Nothing was started, since the draft does not have the task.");
  }
  return { ...now, asked: requireAllowed(now, writes) };
}

type Test = Awaited<ReturnType<typeof savedTest>>;

function isStillShown({ taskId, typed }: Pressed, test: Test) {
  const now = testNow(taskId, typed());
  // What was saved meanwhile can be known before it is read.
  const { value, error } = workspace.snapshot();
  const isNewest = error === undefined && value?.heads.draftId === test.snapshotId;
  return isNewest && !isPending() && now !== undefined && shownOf(now) === shownOf(test);
}

/** The test that the panel holds and its check, or nothing where the panel shows another one by the end of that. */
async function checkedTest(pressed: Pressed) {
  const { taskId } = pressed;
  const test = await savedTest(pressed);
  const { snapshotId, asked } = test;
  const { heads, report, validation } = await checkTest({ snapshotId, ...asked }, { via });
  if (heads.draftId !== snapshotId || !isStillShown(pressed, test)) {
    return undefined;
  }
  if (!validation) {
    void checkWhole(taskId);
    throw new NotStarted(foundText(report, taskId, linkedNow()));
  }
  return { ...test, validationId: validation.validationId };
}

/** Check the test and start it. Answers whether it is settled, which it is not if another one is shown by then. */
async function tryOnce(pressed: Pressed, panel: AbortSignal) {
  const { taskId } = pressed;
  const test = await checkedTest(pressed).finally(() => {
    if (panel.aborted) {
      throw new NotStarted("Nothing was started, since the panel was left or opened anew.");
    }
  });
  if (!test) {
    return false;
  }
  const { snapshotId, validationId, versionId, asked } = test;
  const settled = await startRun(startAction(taskId), { kind: "test", snapshotId, validationId, ...asked });
  if (settled?.state === "refused") {
    throw settled.error;
  }
  if (settled) {
    addTest(taskId, { runId: settled.answer.result.runId, versionId });
  }
  return true;
}

/** Try until the test that was checked is the one that is shown. Answers why none was started. */
async function tryStart(pressed: Pressed, panel: AbortSignal) {
  for (let checks = 0; checks < mostChecks; checks += 1) {
    try {
      if (await tryOnce(pressed, panel)) {
        return undefined;
      }
    } catch (error) {
      if (!isOutdated(error)) {
        return error instanceof NotStarted ? error.message : refusalText(error, linkedNow());
      }
    }
  }
  return "Nothing was started, since the test changed each time that it was checked. Run it again.";
}

/** Save what is typed, check the test that the panel holds then, and start that very one. One at a time for a task. */
export async function startTest(pressed: Pressed) {
  const { taskId } = pressed;
  if (testsOf(taskId).starting) {
    return;
  }
  const starting = new AbortController();
  updateTests(taskId, { starting, refusal: undefined });
  updateTests(taskId, { refusal: await tryStart(pressed, starting.signal), starting: undefined });
}
