import { randomUUID } from "node:crypto";

import { databaseNow, type SettingsRow } from "../../store/saved/operations/live.js";
import type { Moves } from "../../store/saved/operations/generations.js";
import { type OperationEvidence, reserveActivation } from "../../store/saved/operations/write.js";
import { type CheckContext, contextIdOf } from "../check/context.js";
import type { Target } from "../install/gates.js";

import type { OperationCommand } from "./command/accept.js";
import { compare, type Comparison } from "./decide/comparison.js";
import { encodeChangeEvidence, ruleVersions } from "./decide/evidence.js";
import { affectedGates } from "./decide/gates.js";
import { judge } from "./decide/judgement.js";
import { type Rejection, withChanges } from "./decide/rejection.js";
import { type Allowed, type Change, ruleOn } from "./decide/rule.js";
import { authorityMoves } from "./effect/access.js";
import { rememberInputs } from "./effect/input.js";
import { liveTasks } from "./effect/live-tasks.js";
import { situationOf } from "./effect/situation.js";
import { namedTasks } from "./effect/automation.js";
import type { OperationOutcome, OperationResult } from "./outcome.js";
import type { LiveSelection, Operating } from "./selection.js";

/** How long a decision may be stored after it was made. */
const evidenceMs = 10 * 60 * 1000;

/** A change that was allowed, with all that is to be written, none of which anybody can see yet. */
export interface ReadyOperation {
  readonly state: "ready";
  readonly seq: bigint;
  readonly settings: SettingsRow;
  /** Else the live settings are kept, under their ID. */
  readonly isOther: boolean;
  /** What it was decided on, beside what is live. */
  readonly held: readonly string[];
  /** The ID of the context that it was decided in, which also says what each name is of. */
  readonly contextId: string;
  readonly moves: Moves;
  /** The new values of secrets, sealed under their names. */
  readonly sealed: ReadonlyMap<string, string>;
  readonly evidence: OperationEvidence;
  readonly affected: ReadonlyMap<string, Target>;
  readonly result: Omit<OperationResult, "activatedAt">;
}

type Unready = Extract<OperationOutcome, { state: "rejected" | "unavailable" }>;

function rejected({ request, newIds }: OperationCommand, rejections: readonly Rejection[]): Unready {
  return { state: "rejected", requestId: request.requestId, rejections: withChanges(rejections, newIds) };
}

/** The effect of the change on the live tasks. Of the draft nothing is read, so whatever it is stops nobody. */
async function effectOf(
  { reads }: Operating,
  { live, held }: LiveSelection,
  { before, applied }: Comparison,
  { builtins }: Pick<CheckContext, "builtins">,
): Promise<Change> {
  const roots = [...namedTasks(before), ...namedTasks(applied.settings)];
  const tasks = await liveTasks(reads, live.snapshotId, roots);
  await rememberInputs(tasks, [...before.automations, ...applied.settings.automations]);
  const sides = {
    before: situationOf(before, tasks, builtins, held),
    after: situationOf(applied.settings, tasks, builtins, applied.held),
  };
  return { ...sides, applied, judgement: judge(sides.before, sides.after) };
}

const movesOf = ({ before, after, applied, judgement }: Change): Moves => ({
  automations: judgement.moves,
  authorities: authorityMoves(before, after),
  secrets: [
    ...[...applied.set.keys()].map(name => ({ name, deleted: false })),
    ...applied.deleted.map(name => ({ name, deleted: true })),
  ],
});

const blockedIn = ({ judgement }: Change) => judgement.blocked.map(({ automationId }) => automationId);

/** Everything of one decision that is written down about it. */
interface Decided {
  readonly selection: LiveSelection;
  readonly settings: SettingsRow;
  readonly contextId: string;
  readonly allowed: Allowed;
  readonly change: Change;
}

async function evidenceOf(
  { reads }: Operating,
  { selection: { live }, settings, allowed, change }: Decided,
): Promise<OperationEvidence> {
  const { rule, reductions, expansions, check } = allowed;
  const validationId = randomUUID();
  const decidedAt = Math.floor(await databaseNow(reads));
  const expiresAt = decidedAt + evidenceMs;
  const bytes = encodeChangeEvidence({
    ...{ rule, ruleVersion: ruleVersions[rule], reductions, expansions, check },
    blocked: blockedIn(change),
    ...{ validationId, predecessorId: live.activationId, snapshotId: live.snapshotId },
    ...{ settings: { id: settings.id, digest: settings.digest }, decidedAt, expiresAt },
  });
  return { validationId, bytes, expiresAt };
}

async function sealedValues({ sealSecret }: Operating, { secrets }: OperationCommand) {
  const sealed = new Map<string, string>();
  for (const [name, value] of secrets) {
    sealed.set(name, await sealSecret(name, value));
  }
  return sealed;
}

async function readied(
  operating: Operating,
  command: OperationCommand,
  decided: Decided,
  isOther: boolean,
): Promise<ReadyOperation> {
  const { selection, settings, contextId, allowed, change } = decided;
  const evidence = await evidenceOf(operating, decided);
  const sealed = await sealedValues(operating, command);
  const seq = await reserveActivation(operating.reads);
  return {
    ...{ state: "ready", seq, settings, isOther, held: selection.held, contextId, sealed, evidence },
    moves: movesOf(change),
    affected: affectedGates(change),
    result: {
      ...{ form: 1, activationId: randomUUID(), activation: String(seq), settingsId: settings.id },
      ...{ validationId: evidence.validationId, rule: allowed.rule, blocked: blockedIn(change) },
      created: command.request.changes.map((change, index) =>
        isCreated(change) ? (command.newIds[index] ?? null) : null,
      ),
    },
  };
}

const isCreated = (change: OperationCommand["request"]["changes"][number]) =>
  (change.op === "setAutomation" && change.automationId === undefined) ||
  (change.op === "setConnection" && change.connectionId === undefined);

/**
 * Work out what the command does to what is live, and whether it may. It reads and asks, which takes its time, so call
 * it outside a decision. It stores nothing and gives no access: its answer is only held to what is live by whoever
 * commits it.
 */
export async function propose(
  operating: Operating,
  command: OperationCommand,
  selection: LiveSelection,
): Promise<ReadyOperation | Unready> {
  const { reads, contextOf } = operating;
  const { live, held } = selection;
  const compared = await compare(reads, command, { settingsId: live.settingsId, held });
  if ("rejections" in compared) {
    return rejected(command, compared.rejections);
  }
  const { stored, isOther, applied } = compared;
  const settings = { id: isOther ? randomUUID() : live.settingsId, ...stored };
  const context = {
    // Nobody else can change it while it is waited with.
    ...structuredClone(await contextOf(reads, applied.settings)),
    settings: { id: settings.id, digest: settings.digest },
  };
  const change = await effectOf(operating, selection, compared, context);
  const { request, receipt } = command;
  const asked = { intent: request.intent, actor: receipt.principal, snapshotId: live.snapshotId, context };
  const ruling = await ruleOn(operating, change, asked);
  if (ruling.state === "rejected") {
    return rejected(command, ruling.rejections);
  }
  if (ruling.state === "unavailable") {
    return { ...ruling, requestId: request.requestId };
  }
  const contextId = contextIdOf(context);
  return readied(operating, command, { selection, settings, contextId, allowed: ruling, change }, isOther);
}
