import { codes, QuasitError } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import type { LivePoll, Present } from "../../store/polls/live.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { heldRows } from "../../store/saved/operations/authorities.js";
import type { AuthorityKey } from "../../store/saved/operations/generations.js";
import { activatedPair, settingsRow } from "../../store/saved/operations/live.js";
import { declaresItems } from "../../triggers/source.js";
import { automationState } from "../activate/effect/automation.js";
import { decodeSettings, type SavedProducer, type SavedAutomation } from "../activate/settings/form.js";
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

/** What the source of an automation is carried out by, once it is given its input. */
export interface PolledSource {
  readonly root: ObjectId;
  readonly settings: SourceProducer["settings"];
  readonly contract: TaskContract;
  readonly allowed: Omit<AllowedStart, "start" | "given">;
}

/** All of an automation that polls that only another activation changes. */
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
export type PollingAutomation = SavedAutomation & { readonly producer: SourceProducer };

export const isPolling = (automation: SavedAutomation | undefined): automation is PollingAutomation =>
  automation?.producer.kind === "poll";

function refusedAsNone(error: unknown) {
  if (error instanceof RefusedStart) {
    return undefined;
  }
  throw error;
}

function livePoll(automation: PollingAutomation, source: PolledSource): Polled["live"] {
  const { name, enabled, overlap, taskId: targetId, producer } = automation;
  return {
    ...{ sourceId: producer.taskId, targetId, name, enabled, overlap },
    evidence: evidenceOf(source.allowed.terms, source),
  };
}

/** What there is to poll under this activation. Nothing if the source has no terms or declares no items. */
async function workedOut(
  admitting: Admitting,
  activationId: string,
  automationId: string,
): Promise<Polled | undefined> {
  const { reads } = admitting;
  const pair = await activatedPair(reads, activationId);
  const stored = await settingsRow(reads, pair.settingsId);
  const settings = decodeSettings(stored);
  const automation = settings.automations.find(({ id }) => id === automationId);
  if (!isPolling(automation)) {
    return undefined;
  }
  const { producer, taskId } = automation;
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
  const { reach, given } = automationState(situation, automation);
  return {
    source,
    live: livePoll(automation, source),
    executed: [reach, given],
    counts: [root, taskId].flatMap(id => authorityKeys(situation, id)),
    needs: { authorities: found.terms.authorities, ...needsOf({ ...found, given: { automation } }) },
  };
}

type Heads = Pick<WorkspaceHeads, "liveId" | "labelSeq">;

/**
 * What an automation that polls comes to, which is worked out ahead of a transaction, and in it only if something else
 * is live by then. What changes without an activation is looked at in the transaction. It locks the counts of access
 * that the two tasks have, in the order in which whoever changes them does, and nothing else.
 */
export function polledAutomation(admitting: Admitting, automationId: string) {
  let known: (Heads & { readonly polled: Polled | undefined }) | undefined;
  const workOut = async (reads: Queryable, { liveId, labelSeq }: Heads) => {
    known = { liveId, labelSeq, polled: await workedOut({ ...admitting, reads }, liveId, automationId) };
    return known.polled;
  };
  const present: Present = async (session, { activationId }) => {
    const polled = known?.liveId === activationId ? known.polled : await workOut(session, await readHeads(session));
    if (!polled || !(await hasAccess(session, polled.needs))) {
      return undefined;
    }
    const counts = await heldRows(session, polled.counts);
    return { ...polled.live, binding: digestOf(JSON.stringify([polled.executed, counts])) };
  };
  return {
    /** Work out what is live now. Call it before each transaction. */
    ahead: async () => {
      const heads = await readHeads(admitting.reads);
      // A run of the source keeps what everything was called when it was admitted.
      const isKnown = known?.liveId === heads.liveId && known.labelSeq === heads.labelSeq;
      // What was refused can be allowed by now without another activation, as by a secret that was set.
      return isKnown && known?.polled ? known.polled : workOut(admitting.reads, heads);
    },
    /** That of what the last transaction went by. */
    source: () => {
      if (!known?.polled) {
        throw new QuasitError(codes.internal, "A poll was reserved of an automation that has none");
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

export type PolledAutomation = ReturnType<typeof polledAutomation>;
