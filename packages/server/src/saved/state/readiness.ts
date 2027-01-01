import type { LivePoll } from "../../store/polls/live.js";
import { declaresItems } from "../../triggers/source.js";
import { gateIds } from "../activate/decide/gates.js";
import { distinct } from "../activate/effect/reach.js";
import type { Situation } from "../activate/effect/situation.js";
import { workflowState } from "../activate/effect/workflow.js";
import type { SavedWorkflow } from "../activate/settings/form.js";
import type { Refusal } from "../admit/refusal.js";
import type { RunTerms, TermsOutcome } from "../admit/terms.js";
import type { ObjectId } from "../identity/ids.js";
import type { LiveInstallation } from "../install/live.js";
import { evidenceOf } from "../polls/evidence.js";
import { isPolling, type PollingWorkflow } from "../polls/polled.js";
import { areOpen } from "../start/admit.js";
import { inputRefusals } from "../start/argument.js";
import { type Given, givenBy } from "../start/given.js";
import type { Admitting } from "../start/start.js";

/** What this process knows of what a workflow would use. */
export interface Judging extends Pick<Admitting, "gates"> {
  readonly installation: Pick<LiveInstallation, "state">;
}

/** What there is to start under the settings that are live, read already. */
export interface Startable {
  readonly situation: Situation;
  /** For each task of `rootsOf`. */
  readonly outcomes: ReadonlyMap<string, TermsOutcome>;
}

export interface Readiness {
  /** What keeps the workflow from being started or polled, by IDs. What occupies it is not among it. */
  readonly blockers: readonly Refusal[];
  /** What can be proven of the stream of its source now. Nothing of a source that may not be polled. */
  readonly evidence: LivePoll["evidence"] | undefined;
}

/** The tasks that it starts. */
export const rootsOf = (workflow: SavedWorkflow) =>
  [workflow.taskId, ...(isPolling(workflow) ? [workflow.producer.taskId] : [])].map(id => id as ObjectId);

/** What is being replaced, or could not be built, of what the workflow would use. */
function shutOf({ gates, installation }: Judging, workflowId: string, { connections }: RunTerms): Refusal[] {
  const isShut = (gate: string) => !areOpen({ gates }, { gates: [gate] });
  const codes = new Map(installation.state().problems.map(({ connectionId, code }) => [connectionId, code]));
  const isWorkflowShut = [gateIds.server, gateIds.workflow(workflowId)].some(isShut);
  return [
    ...(isWorkflowShut ? [{ code: "closed", kind: "workflow", id: workflowId } as const] : []),
    ...connections
      .filter(({ id }) => isShut(gateIds.connection(id)))
      .map(({ id }): Refusal => ({ code: codes.get(id) ?? "closed", kind: "connection", id })),
  ];
}

/** Stands for each slot, in the years that a schema would take. Always the same, so that what is found is kept. */
const anySlot = Date.UTC(2027, 0, 1);

/** What each of its tasks is given, as far as that is known before, which is not what a source will return. */
function givenTo(workflow: SavedWorkflow, { settings }: Situation): readonly Pick<Given, "root" | "input">[] {
  const { id: workflowId, producer } = workflow;
  return producer.kind === "poll"
    ? [{ root: producer.taskId as ObjectId, input: { settings: producer.settings } }]
    : [givenBy({ kind: "workflow", workflowId, actor: "" }, settings, anySlot)];
}

function blockersOf(judging: Judging, { situation, outcomes }: Startable, workflow: SavedWorkflow) {
  const ofTasks = rootsOf(workflow).flatMap(root => {
    const outcome = outcomes.get(root);
    return outcome?.state === "allowed" ? shutOf(judging, workflow.id, outcome.terms) : (outcome?.refusals ?? []);
  });
  // Without terms a start does not come to the input.
  const ofInputs = givenTo(workflow, situation)
    .filter(({ root }) => outcomes.get(root)?.state === "allowed")
    .flatMap(given => inputRefusals(situation, given));
  const { faults } = workflowState(situation, workflow);
  return distinct([...faults.map(({ blocker }): Refusal => blocker), ...ofTasks, ...ofInputs]);
}

/** As a poll goes by it, which `polledWorkflow` works out for one workflow. */
function evidenceNow({ situation: { tasks }, outcomes }: Startable, { producer }: PollingWorkflow) {
  const outcome = outcomes.get(producer.taskId);
  const contract = tasks.get(producer.taskId)?.contract;
  return outcome?.state === "allowed" && contract && declaresItems(contract.output)
    ? evidenceOf(outcome.terms, { contract, settings: producer.settings })
    : undefined;
}

/** Whether the workflow could be started now, as `prepareStart` and a poll would find it. */
export const readinessOf = (judging: Judging, startable: Startable, workflow: SavedWorkflow): Readiness => ({
  blockers: blockersOf(judging, startable, workflow),
  evidence: isPolling(workflow) ? evidenceNow(startable, workflow) : undefined,
});
