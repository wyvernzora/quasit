import type { TaskDriver } from "@quasit/core";

import type { Queryable } from "../../store/queryable.js";
import { allowanceFor } from "../admission/model-grants.js";
import type { Tasks } from "../admission/graph.js";
import type { ChangeHost } from "../changes/make.js";
import { runOwner } from "../changes/owner.js";
import type { EnvelopeBody, TestRules } from "../frames/kinds.js";
import { type AskingModels, recordedInference } from "../models/recorder.js";

import type { Stoppable } from "./attempt.js";

/** What the tasks of runs are executed with. */
export interface DrivingHost {
  /** The driver of TypeScript tasks. */
  readonly driver: TaskDriver;
  /** That of inference tasks. Each of its requests to a model goes by `sender`. */
  readonly inference: TaskDriver;
  readonly sender: AskingModels["sender"];
  /** Where the spend of runs is stored. */
  readonly db: Queryable;
  /** What runs change what the server stores with, and are checked by before each request. */
  readonly changes: ChangeHost;
}

/** A run whose tasks were loaded, in the present execution of it. */
interface DrivenRun extends Pick<AskingModels, "leases" | "reading">, Pick<EnvelopeBody, "limits"> {
  readonly id: string;
  readonly test: Pick<TestRules, "modelGrants"> | undefined;
  readonly tasks: Tasks;
}

/** The drivers for each attempt at the run. */
export function driversFor(host: DrivingHost, run: DrivenRun) {
  const { sender, db, changes } = host;
  const { id, tasks, leases, reading } = run;
  const spending = { host: { ...changes, db }, owner: () => runOwner(id), leases, reading };
  const asking = { ...spending, sender, tasks, allowanceOf: allowanceOf(run) };
  return (attempt: Stoppable): Readonly<Record<string, TaskDriver>> => ({
    typescript: host.driver,
    inference: recordedInference(host.inference, asking, attempt),
  });
}

/** A test run spends its grants. Any other is charged too, with no less than core lets it spend. */
function allowanceOf({ limits, test }: Pick<DrivenRun, "limits" | "test">): AskingModels["allowanceOf"] {
  const { maxModelRequests: maxRequests, maxTokens } = limits;
  return ({ provider, model }, { manifest, revision }) => {
    const grant = { task: manifest.name, revision, provider, model };
    return test
      ? allowanceFor(test.modelGrants, grant)
      : { grant, limits: { maxRequests, maxTokens, tokenCeiling: "soft" } };
  };
}
