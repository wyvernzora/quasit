import { Error as LibraryError } from "@dbos-inc/dbos-sdk";

import {
  codes,
  type Journal,
  journalProtocol,
  type JournalStep,
  maxToolErrorText,
  type Recorded,
  ReplayError,
  type SavedStep,
} from "@quasit/core";

import type { Target } from "../../saved/link/target.js";
import type { Called } from "../admission/called.js";
import type { FrameBodies, FrameKind, Listing, OperationReceipt } from "../frames/kinds.js";
import type { FrameSealing, StepHead } from "../frames/seal.js";
import type { KeyRing } from "../key-ring.js";
import { OutsideRunError, stopsRun } from "../library.js";
import type { PrivateOperations } from "../private/operations.js";
import { savedStepOf, stepNames } from "../step-name.js";
import type { Storing } from "../workflow.js";

import { ceilingsFor } from "./ceilings.js";
import { recordFrame, type RecordStops } from "./record.js";

/** The version of the form in which the server writes a run's steps. */
const stepEpoch = 5;

/** The first step of every run. Core's position `n` is the library's step `n + 1`. */
const discoveryName = `${String(stepEpoch)}:discovery`;

/** How this journal names the steps of a run. */
export const stepNameForm = {
  discovery: discoveryName,
  epoch: stepEpoch,
  protocol: journalProtocol,
};

export interface RunRecording {
  /** The run that calls. No run is forked, so it is also the lineage of the run's records. */
  readonly id: string;
  readonly keys: KeyRing;
  /** The key that sealed the run's envelope. */
  readonly keyId: string;
  /** The most bytes any value of the run may have, as core counts them. */
  readonly maxBytes: number;
  /** The names of the steps that earlier attempts saved, by their number. */
  readonly steps: ReadonlyMap<number, string>;
  /** Ask the sources of the run's tools, unless an earlier attempt did. What it throws is stored as the run's failure. */
  readonly discover: () => Promise<readonly Listing[]>;
  readonly storing: Storing;
  /** What its steps tell of what the engine knows by ID. Without it the engine has the names themselves. */
  readonly called?: Called | undefined;
  /** The private state that the run's calls act on, restored to what the saved steps say. */
  readonly operations: PrivateOperations;
  /** The paths of the calls whose request was handed over to be sent. */
  readonly handedOff: ReadonlySet<string>;
  /** Gets the library's own reason when it stops a step that is under way. */
  readonly stop: RecordStops["stop"];
  readonly cutoff: RecordStops["cutoff"];
  /** Whole milliseconds since the epoch, by which each step is timed. */
  readonly now: () => number;
}

/**
 * The journal of the run that calls, which must not have recorded a step before, for this attempt at it. What earlier
 * attempts saved is refused with a `ReplayError` unless it begins with the run's discovery.
 */
export async function openJournal(recording: RunRecording) {
  const { id, keys, keyId, maxBytes, steps, discover, operations, handedOff, storing, called } = recording;
  const { stop, cutoff, now } = recording;
  if (steps.size > 0 && steps.get(0) !== discoveryName) {
    throw new ReplayError("The saved steps do not begin with the run's discovery");
  }
  const ceilings = ceilingsFor(maxBytes);
  const nameOf = stepNames({ keys, keyId, lineage: id, maxBytes: ceilings.subject });
  const sealing = { keys, lineage: id, maxBytes: ceilings.frame };
  const discoveredAt = now();
  const { guard, revoke, revoked } = whileOwned(id);
  const recordNew = refusingRepeats(steps, { sealing, storing, stops: { stop, revoked, cutoff } });
  const discoveryHead = { kind: "discovery", path: "0", operation: { position: 0, name: discoveryName } } as const;
  const discovery = await recordNew(discoveryHead, async () => ({ at: discoveredAt, listing: await discover() }));
  const journal: Journal = {
    saved: savedByCore(steps),
    name: step => nameOf({ epoch: stepEpoch, ...step }),
    record: (position, name, step, write) =>
      guard(async () => {
        // Now, since the write waits for the call's turn.
        const at = now();
        const { kind, path } = step;
        const marked = async () => {
          const body = labelled(await write(at), called);
          const marks = { ...timeRefusalOf(step), ...receiptOf(step, operations), ...handOffOf(path, body, handedOff) };
          return { ...body, at, ...marks } as FrameBodies[typeof kind];
        };
        const stored = await recordNew({ kind, path, operation: { position: position + 1, name } }, marked);
        if (kind === "result") {
          operations.settle(path, (stored as FrameBodies["result"]).operation);
        }
        // Core does not know what a request to a model or its answer is.
        return asCores(stored) as unknown as Recorded<typeof kind>;
      }),
  };
  return {
    journal,
    /** What the sources answered the first attempt. */
    discovery,
    /**
     * Refuse every later record: another attempt may own the run now. Of those under way, one that has what it records
     * goes on, and the others end.
     */
    revoke,
  };
}

/** What core records of a call or its end, with the names that people have for what the engine knows by ID. */
function labelled<Body extends object>(body: Body, called: Called | undefined): Body {
  if (!called) {
    return body;
  }
  const { name, message, errorText } = body as { name?: string; message?: string; errorText?: string };
  return {
    ...body,
    ...(name !== undefined && called.targetOf(name)),
    ...(message !== undefined && { message: called.told(message).slice(0, maxToolErrorText) }),
    ...(errorText !== undefined && { errorText: called.told(errorText).slice(0, maxToolErrorText) }),
  };
}

/** The journal's own mark of a call that was refused for time, which core records in its name alone. */
const timeRefusalOf = ({ kind, subject }: JournalStep) =>
  kind === "open" && subject.refusal?.error === codes.timeout ? { timeRefusal: true } : {};

/** What a call did to the private state, which is known once it has ended, whatever its end says of that. */
function receiptOf({ kind, path }: JournalStep, operations: PrivateOperations) {
  const operation = kind === "result" ? operations.receiptOf(path) : undefined;
  return operation && { operation };
}

/** The journal's own mark of a call or a request that was given up though its request may have taken effect. */
const handOffOf = (path: string, body: object, handedOff: ReadonlySet<string>) =>
  ("chargedBytes" in body || "requests" in body) && "error" in body && isGivenUp(body.error) && handedOff.has(path)
    ? { handedOff: true }
    : {};

const isGivenUp = (error: unknown) => error === codes.timeout || error === codes.cancelled;

interface Marks {
  timeRefusal?: true;
  operation?: OperationReceipt;
  handedOff?: true;
}

/** What core gave to be recorded, without what the journal itself adds. */
function asCores<Body extends object>(body: Body) {
  const recorded: Body & { target?: Target } & Marks = { ...body };
  delete recorded.target;
  delete recorded.timeRefusal;
  delete recorded.handedOff;
  delete recorded.operation;
  return recorded;
}

/** The saved steps but the discovery, by core's positions. */
function savedByCore(steps: ReadonlyMap<number, string>) {
  const saved = new Map<number, SavedStep>();
  for (const [step, name] of steps) {
    const one = savedStepOf(name);
    if (one) {
      saved.set(step - 1, one);
    } else if (step !== 0) {
      throw new ReplayError(`The saved step ${String(step)} is not one of this server's`);
    }
  }
  return saved;
}

/** Whether its step is saved right after the one in which the same call or request was opened. */
const isEnd = (kind: FrameKind) => kind === "result" || kind === "answer";

interface Recording extends Pick<RunRecording, "storing"> {
  readonly sealing: FrameSealing;
  readonly stops: RecordStops;
}

/**
 * Lets a step be written only if no earlier attempt saved it or, for a result or an answer, the step right before it,
 * whose call or request may have been made then. The library asks for neither as long as it answers with what was read
 * before. It would store whatever a step throws, so a refused step never ends, and the refusal comes out beside it.
 */
function refusingRepeats(saved: ReadonlyMap<number, string>, { sealing, storing, stops }: Recording) {
  const steps = new Set(saved.keys());
  return <K extends FrameKind>(head: StepHead<K>, write: () => Promise<FrameBodies[K]>) => {
    const step = head.operation.position;
    const { promise: refused, reject } = Promise.withResolvers<never>();
    const writeNew = () => {
      if (!steps.has(step) && !(isEnd(head.kind) && steps.has(step - 1))) {
        return write();
      }
      reject(new ReplayError(`An earlier attempt had reached the step ${String(step)}: ${head.kind} of ${head.path}`));
      return new Promise<never>(() => undefined);
    };
    const recorded = recordFrame(head, () => writeNew().finally(countStoring), sealing, stops);
    // Not before there is a body, since a step that is stopped before that never ends.
    const countStoring = () => {
      const end = storing.begin();
      recorded.then(end, end);
    };
    return Promise.race([recorded, refused]);
  };
}

/** Lets an attempt record until it is revoked, or until the library stops it, since another may own the run then. */
function whileOwned(id: string) {
  const control = new AbortController();
  const revoked = control.signal;
  const revoke = () => {
    control.abort(new LibraryError.DBOSWorkflowConflictError(id));
  };
  const guard = async <T>(record: () => Promise<T>) => {
    if (revoked.aborted) {
      throw new OutsideRunError("The attempt at the run that this journal is of has ended");
    }
    try {
      return await record();
    } catch (error) {
      if (stopsRun(error)) {
        revoke();
      }
      throw error;
    }
  };
  return { guard, revoke, revoked };
}
