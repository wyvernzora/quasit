import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { firstSegment, type OwnedExecution, type Phase, refused, validGenerations, validInstants } from "./segment.js";
import { moveSegment, readSegment, reopenSegment } from "./statements.js";

interface Move {
  readonly automationId: string;
  /** What ends: the open segment of the execution, if it has the generation and one of the phases. */
  readonly source: OwnedExecution & { readonly phases: readonly Phase[] };
  readonly target: RunGeneration & { readonly phase: Phase };
}

async function move(db: Queryable, { automationId, source, target }: Move, at: number) {
  const { runId, phase, generation } = target;
  validText(automationId, source.id, runId);
  validInstants(at);
  validGenerations(source.generation, generation);
  const handedOffBy = source.kind === "poll" ? source.id : undefined;
  const recorded = await firstSegment(db, readSegment, [automationId, "run", runId, phase, generation, handedOffBy]);
  const ends = [automationId, source.kind, source.id, source.phases];
  const starts = [runId, phase, at, source.generation, generation];
  const segment = recorded ?? (await firstSegment(db, moveSegment, [...ends, ...starts]));
  if (!segment) {
    throw refused("Occupancy transition conflicts with what is recorded");
  }
  return segment;
}

/** The segment in which the run ran in the generation, if it has returned to the queue since. */
async function supersededRunning(db: Queryable, automationId: string, { runId, generation }: RunGeneration) {
  validText(automationId, runId);
  validGenerations(generation);
  const next = await firstSegment(db, readSegment, [automationId, "run", runId, "queued", generation + 1, undefined]);
  return next && firstSegment(db, readSegment, [automationId, "run", runId, "running", generation, undefined]);
}

/** A run in the generation that its caller believes to own, as its open segment has it. */
export interface RunGeneration {
  readonly runId: string;
  readonly generation: number;
}

/** The transitions that end one segment and start the next at the same instant, but for `reopen`. */
export function occupancyMoves(db: Queryable) {
  return {
    /**
     * End the poll as its run is queued, once the source's execution has ended. The caller has asked for a `blocker`
     * other than this poll. If the hand-off may have been made before, it asks for the `latest` segment of the run
     * first, and for a blocker only if there is none.
     */
    handOff(automationId: string, { pollId, runId }: { pollId: string; runId: string }, at: number) {
      const source = { kind: "poll", id: pollId, phases: ["poll"], generation: 0 } as const;
      return move(db, { automationId, source, target: { runId, phase: "queued", generation: 0 } }, at);
    },

    /**
     * Only once the executor's claim to the run is verified. An executor of an older generation is answered the segment
     * in which that one ran, which has ended, so it must not go on.
     */
    enter(automationId: string, { runId, generation }: RunGeneration, at: number) {
      const source = { kind: "run", id: runId, phases: ["queued"], generation } as const;
      return move(db, { automationId, source, target: { runId, phase: "running", generation } }, at);
    },

    /** Return the running run to the queue, in the generation given, which is one more than it ran in. */
    requeue(automationId: string, { runId, generation }: RunGeneration, at: number) {
      const source = { kind: "run", id: runId, phases: ["running"], generation: generation - 1 } as const;
      return move(db, { automationId, source, target: { runId, phase: "queued", generation } }, at);
    },

    /**
     * Queue a run again whose last segment was closed, in the generation after it. Writes nothing if one is open or the
     * run never had any. No `blocker` is asked for, so the caller has to know that no other start came between.
     */
    async reopen(automationId: string, runId: string, at: number) {
      validText(automationId, runId);
      validInstants(at);
      await guarded(db.query(reopenSegment, [automationId, runId, at]));
    },

    /**
     * Record that the run was cancelled while physical work of it remains. An owner of an older generation is answered
     * the segment in which that one ran, which has ended.
     */
    async drain(automationId: string, owned: RunGeneration, at: number) {
      const { runId, generation } = owned;
      const source = { kind: "run", id: runId, phases: ["queued", "running"], generation } as const;
      const superseded = await supersededRunning(db, automationId, owned);
      return superseded ?? move(db, { automationId, source, target: { runId, phase: "draining", generation } }, at);
    },
  };
}
