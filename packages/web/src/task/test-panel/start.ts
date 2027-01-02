import { checkTest } from "@quasit/api/internal";

import { via } from "../../api/client.js";
import { checkWhole } from "../../draft/findings.js";
import { unsavedTask } from "../../draft/session.js";
import { exactJson } from "../../format/exact-json.js";
import { commandOf, startRun } from "../../saved/command.js";
import { draft } from "../../saved/members.js";
import { flush, isDraftShown, isPending, pendingPlaces } from "../../saved/pending.js";
import { refreshWorkspace, workspace } from "../../saved/workspace.js";
import { linkedNow } from "../../tasks/linked.js";
import { toolList } from "../grant-tool/tools.js";

import { type Asked, callPaths } from "./call-paths.js";
import { foundText, isOutdated, refusalText } from "./obstacles.js";
import { type Refused, valueFaults } from "./refused.js";
import { testPlan, type Typed } from "./run.js";
import { addTest, testsOf, updateTests } from "./store.js";

/** The command of a start, for when nobody knows what came of it. */
export const startAction = (taskId: string) => "test/" + taskId;

/** How often a test is checked that changes while it is. */
const mostChecks = 5;

/** The test as the panel shows it now, of the task as the draft has it, or nothing while the draft does not have it. */
function typedTest(taskId: string, typed: Typed) {
  const { snapshotId } = draft.snapshot().value ?? {};
  const linked = linkedNow();
  const task = linked.tasks.get(taskId);
  if (snapshotId === undefined || !task) {
    return undefined;
  }
  const { rows } = callPaths(task, { linked, tools: toolList.snapshot().value, unbuilt: [] });
  const plan = testPlan({ task, rows, typed, errors: 0, isStarting: false });
  return { snapshotId, versionId: task.versionId, plan };
}

type Now = NonNullable<ReturnType<typeof typedTest>>;

export interface Pressed {
  readonly taskId: string;
  /** What is typed at the moment that it is called. */
  readonly typed: () => Typed;
  /** The targets that the button said would write for real. */
  readonly writes: ReadonlySet<string>;
}

/** Why the button has to be pressed again. */
export class NotStarted extends Error {}

/** The test that was checked is not the one that is wanted any more, so that one is checked. */
class Changed extends Error {}

/**
 * All that the user was shown of a test and agreed to: the draft that it is of, what is sent, and what of that writes.
 * One is only started while all of it is as it was when it was checked.
 */
interface Test {
  readonly snapshotId: string;
  /** The version of its task. */
  readonly versionId: string;
  readonly asked: Asked;
  readonly writes: readonly string[];
}

/** A test to start, which can become another one while it is checked. */
interface Wanted {
  readonly taskId: string;
  /** The command that starts it. */
  readonly action: string;
  /** The test as it is when this is called. Throws a `NotStarted` where there is none that may start. */
  readonly testNow: () => Test;
  /** Aborted once the panel that it is from is gone. */
  readonly panel?: AbortSignal;
}

/** Neither where nobody knows whether it was started. */
interface Started {
  readonly run?: { readonly runId: string; readonly test: Test };
  /** Why nothing was started. */
  readonly refusal?: string;
  /** What the server had against the values of the test, if it refused it. */
  readonly faults?: Refused["faults"];
}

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

/** The test that the panel holds. */
function panelTest({ taskId, typed, writes }: Pressed): Test {
  const now = typedTest(taskId, typed());
  if (!now) {
    throw new NotStarted("Nothing was started, since the draft does not have the task.");
  }
  const { snapshotId, versionId, plan } = now;
  return { snapshotId, versionId, asked: requireAllowed(now, writes), writes: plan.writes.map(({ id }) => id) };
}

function isStillWanted({ testNow }: Wanted, test: Test) {
  // What was saved meanwhile can be known before it is read.
  const { value, error } = workspace.snapshot();
  const isNewest = error === undefined && value?.heads.draftId === test.snapshotId;
  return isNewest && !isPending() && exactJson(testNow()) === exactJson(test);
}

/** The test that is wanted once all is saved, and its check, or nothing where another one is wanted by the end of that. */
async function checkedTest(wanted: Wanted) {
  const { taskId, testNow } = wanted;
  await saveAndRead();
  const test = testNow();
  const { snapshotId, asked } = test;
  const { heads, report, validation } = await checkTest({ snapshotId, ...asked }, { via });
  if (heads.draftId !== snapshotId || !isStillWanted(wanted, test)) {
    return undefined;
  }
  if (!validation) {
    void checkWhole(taskId);
    throw new NotStarted(foundText(report, taskId, linkedNow()));
  }
  return { test, validationId: validation.validationId };
}

/** Check the test and start it. Answers what came of that, or nothing if another one is wanted by then. */
async function tryOnce(wanted: Wanted): Promise<Started | undefined> {
  const requirePanel = () => {
    if (wanted.panel?.aborted) {
      throw new NotStarted("Nothing was started, since the panel was left or opened anew.");
    }
  };
  const checked = await checkedTest(wanted).finally(requirePanel);
  if (!checked) {
    return undefined;
  }
  const { test, validationId } = checked;
  const { snapshotId, asked } = test;
  const start = { kind: "test" as const, snapshotId, validationId, ...asked };
  const settled = await startRun(wanted.action, start, () => {
    requirePanel();
    if (!isStillWanted(wanted, test)) {
      throw new Changed();
    }
  });
  if (settled?.state === "refused") {
    throw settled.error;
  }
  return settled ? { run: { runId: settled.answer.result.runId, test } } : {};
}

/** Save what is typed, and try until the test that was checked is the one that is wanted, and start that very one. */
export async function startWanted(wanted: Wanted): Promise<Started> {
  for (let checks = 0; checks < mostChecks; checks += 1) {
    try {
      const started = await tryOnce(wanted);
      if (started) {
        return started;
      }
    } catch (error) {
      if (!(error instanceof Changed) && !isOutdated(error)) {
        return error instanceof NotStarted
          ? { refusal: error.message }
          : { refusal: refusalText(error, linkedNow()), faults: valueFaults(error) };
      }
    }
  }
  return { refusal: "Nothing was started, since the test changed each time that it was checked. Run it again." };
}

/**
 * Start the test that the panel holds. One at a time for a task. What comes of it is not shown in a panel that was opened
 * from a run meanwhile, as that holds another test.
 */
export async function startTest(pressed: Pressed) {
  const { taskId } = pressed;
  const { starting: earlier, cleared } = testsOf(taskId);
  if (earlier) {
    return;
  }
  const starting = new AbortController();
  updateTests(taskId, { starting, refusal: undefined, refused: undefined });
  let sent = pressed.typed();
  const testNow = () => {
    sent = pressed.typed();
    return panelTest({ ...pressed, typed: () => sent });
  };
  const action = startAction(taskId);
  const { run, refusal, faults } = await startWanted({ taskId, action, testNow, panel: starting.signal });
  const isCleared = testsOf(taskId).cleared !== cleared;
  if (run && !isCleared) {
    addTest(taskId, { runId: run.runId, versionId: run.test.versionId });
  }
  const refused = faults && { typed: sent, faults };
  updateTests(taskId, { starting: undefined, ...(!isCleared && { refusal, refused }) });
}
