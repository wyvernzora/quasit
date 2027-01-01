import { codes, QuasitError } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import type { LivePoll, Present } from "../../store/polls/live.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { heldRows } from "../../store/saved/operations/authorities.js";
import type { AuthorityKey } from "../../store/saved/operations/generations.js";
import { activatedPair, settingsRow } from "../../store/saved/operations/live.js";
import { declaresItems } from "../../triggers/source.js";
import type { Situation } from "../activate/effect/situation.js";
import { workflowState } from "../activate/effect/workflow.js";
import { decodeSettings, type SavedProducer, type SavedWorkflow } from "../activate/settings/form.js";
import { authorityKeys } from "../admit/access.js";
import type { ObjectId } from "../identity/ids.js";
import type { TaskContract } from "../prepare/contract.js";
import { areOpen, hasAccess } from "../start/admit.js";
import type { AllowedStart } from "../start/argument.js";
import { liveBasis } from "../start/basis.js";
import { needsOf } from "../start/prepare.js";
import { RefusedStart } from "../start/refused.js";
import type { Admitting, PreparedStart } from "../start/start.js";
import { allowedTerms, situationUnder } from "../start/terms.js";

import { evidenceOf } from "./evidence.js";

/** What the source of a workflow is carried out by, once it is given its input. */
export interface PolledSource {
  readonly root: ObjectId;
  readonly settings: SourceProducer["settings"];
  readonly contract: TaskContract;
  readonly allowed: Omit<AllowedStart, "start" | "given">;
}

/** All of a workflow that polls that only another activation changes. */
interface Polled {
  readonly source: PolledSource;
  readonly live: Omit<LivePoll, "binding">;
  /** All that the two tasks execute and are given. */
  readonly executed: readonly unknown[];
  /** Every count that can say something of what either may use. */
  readonly counts: readonly AuthorityKey[];
  /** What the source needs to be polled. */
  readonly needs: Pick<PreparedStart, "authorities" | "secrets" | "gates">;
}

export type SourceProducer = Extract<SavedProducer, { readonly kind: "poll" }>;
export type PollingWorkflow = SavedWorkflow & { readonly producer: SourceProducer };

export const isPolling = (workflow: SavedWorkflow | undefined): workflow is PollingWorkflow =>
  workflow?.producer.kind === "poll";

function refusedAsNone(error: unknown) {
  if (error instanceof RefusedStart) {
    return undefined;
  }
  throw error;
}

function livePoll({ tasks }: Situation, workflow: PollingWorkflow, source: PolledSource): Polled["live"] {
  const { name, enabled, overlap, taskId: targetId, producer } = workflow;
  const sourceId = producer.taskId;
  const nameOf = (id: string) => tasks.get(id)?.name ?? id;
  return {
    ...{ sourceId, targetId, enabled, overlap },
    names: { workflow: name, source: nameOf(sourceId), target: nameOf(targetId) },
    evidence: evidenceOf(source.allowed.terms, source),
  };
}

/** What there is to poll under this activation. Nothing if the source has no terms or declares no items. */
async function workedOut(admitting: Admitting, activationId: string, workflowId: string): Promise<Polled | undefined> {
  const { reads } = admitting;
  const pair = await activatedPair(reads, activationId);
  const stored = await settingsRow(reads, pair.settingsId);
  const settings = decodeSettings(stored);
  const workflow = settings.workflows.find(({ id }) => id === workflowId);
  if (!isPolling(workflow)) {
    return undefined;
  }
  const { producer, taskId } = workflow;
  const root = producer.taskId as ObjectId;
  const basis = liveBasis(pair, root);
  const found = await allowedTerms(admitting, pair, settings, basis).catch(refusedAsNone);
  const contract = found?.situation.tasks.get(root)?.contract;
  if (!found || !contract || !declaresItems(contract.output)) {
    return undefined;
  }
  const allowed = { ...found, basis, settings: { id: stored.id, digest: stored.digest } };
  const source = { root, settings: producer.settings, contract, allowed };
  const situation = await situationUnder(admitting, pair.snapshotId, settings, [root, taskId]);
  const { reach, given } = workflowState(situation, workflow);
  return {
    source,
    live: livePoll(situation, workflow, source),
    executed: [reach, given],
    counts: [root, taskId].flatMap(id => authorityKeys(situation, id)),
    needs: { authorities: found.terms.authorities, ...needsOf({ ...found, given: { workflow } }) },
  };
}

/**
 * What a workflow that polls comes to, which is worked out ahead of a transaction, and in it only if something else is
 * live by then. What changes without an activation is looked at in the transaction. It locks the counts of access that
 * the two tasks have, in the order in which whoever changes them does, and nothing else.
 */
export function polledWorkflow(admitting: Admitting, workflowId: string) {
  let known: { readonly activationId: string; readonly polled: Polled | undefined } | undefined;
  const workOut = async (reads: Queryable, activationId: string) => {
    known = { activationId, polled: await workedOut({ ...admitting, reads }, activationId, workflowId) };
    return known.polled;
  };
  const present: Present = async (session, { activationId }) => {
    const polled = known?.activationId === activationId ? known.polled : await workOut(session, activationId);
    if (!polled || !(await hasAccess(session, polled.needs))) {
      return undefined;
    }
    const counts = await heldRows(session, polled.counts);
    return { ...polled.live, binding: digestOf(JSON.stringify([polled.executed, counts])) };
  };
  return {
    /** Work out what is live now. Call it before each transaction. */
    ahead: async () => {
      const { liveId } = await readHeads(admitting.reads);
      // What was refused can be allowed by now without another activation, as by a secret that was set.
      return known?.polled && known.activationId === liveId ? known.polled : workOut(admitting.reads, liveId);
    },
    /** That of what the last transaction went by. */
    source: () => {
      if (!known?.polled) {
        throw new QuasitError(codes.internal, "A poll was reserved of a workflow that has none");
      }
      return known.polled.source;
    },
    /** For a decision. What a source needs may be replaced meanwhile, which does not undo what it returned. */
    present,
    /** For a reservation: nothing that the source needs is being replaced either. */
    presentOpen: (async (session, asked) => {
      const live = await present(session, asked);
      return live && known?.polled && areOpen(admitting, known.polled.needs) ? live : undefined;
    }) satisfies Present,
  };
}

export type PolledWorkflow = ReturnType<typeof polledWorkflow>;
