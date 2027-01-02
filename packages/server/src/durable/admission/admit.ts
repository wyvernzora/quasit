import type { JsonObject, TaskCatalog, TaskLimits, TaskRevision, TestPlan } from "@quasit/core";

import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import { signedZero } from "../encode-json.js";
import type { EnvelopeBody, TestRules } from "../frames/kinds.js";

import { digestOf } from "./catalog.js";
import { reachedTasks } from "./graph.js";
import { admittedLimits } from "./sizes.js";
import { currentTerms, type TermsHost } from "./terms.js";

/** What a run is admitted by, all of it the server's own. */
export interface AdmissionHost extends TermsHost {
  readonly catalog: TaskCatalog;
  readonly revisions: TaskRevisionStore;
}

interface RunRequest {
  readonly task: string;
  readonly input: JsonObject;
  readonly test?: TestPlan;
  /** The host's own ceilings, over core's defaults. */
  readonly limits?: Partial<TaskLimits>;
}

/** The rules of a test run with this plan, which may ask no model. */
export const rulesOf = (plan: TestPlan): TestRules => ({ live: [], answers: {}, ...plan, modelGrants: [] });

/** Keep the tasks that the run can reach, and answer what it is to be started with, on the terms of now. */
export async function admitRun(
  { catalog, revisions, ...host }: AdmissionHost,
  { task, limits, input, test }: RunRequest,
): Promise<EnvelopeBody> {
  const { tasks } = await catalog.snapshot();
  const reached = reachedTasks(tasks, task);
  const texts = reached.map(textOf);
  await revisions.keep(texts);
  return {
    task,
    input,
    ...(test && { test: rulesOf(test) }),
    limits: admittedLimits(limits),
    snapshot: { tasks: texts.map(({ revision, text }) => ({ revision, digest: digestOf(text) })) },
    terms: currentTerms({ reached, tasks }, host, test ? "private" : "server"),
  };
}

const textOf = (task: TaskRevision) => ({ revision: task.revision, text: JSON.stringify(task, signedZero) });
