import { codes, QuasitError } from "../../errors.js";
import type { RunStore } from "../run.js";
import { runSummary } from "../../history/summary.js";
import type { RunEvent, RunHeader, RunSummary } from "../../history/trace.js";

interface StoredRun {
  summary: RunSummary;
  events: RunEvent[];
}

/** The object name of a commit in a SHA-1 or a SHA-256 repository, as every adapter checks it. */
const objectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A SHA-256 digest, as every adapter checks an overlay's. */
const digest = /^[0-9a-f]{64}$/;

/** Commit each write synchronously so concurrent appends retain submission order. */
export function inMemoryRunStore(): RunStore {
  const runs = new Map<string, StoredRun>();
  return {
    create(header) {
      return createRun(runs, header);
    },
    append(runId, event) {
      const run = runs.get(runId);
      if (run?.summary.status !== "running") {
        return Promise.reject(new QuasitError(codes.invalid, "Run is missing or ended"));
      }
      run.events.push(structuredClone(event));
      if (event.type === "ended") {
        run.summary = { ...run.summary, status: event.status, endedAt: event.at };
      }
      return Promise.resolve();
    },
    async *list() {
      for (const run of runs.values()) {
        yield Promise.resolve(structuredClone(run.summary));
      }
    },
    read(runId) {
      const run = runs.get(runId);
      return Promise.resolve(run && { ...structuredClone(run.summary), events: structuredClone(run.events) });
    },
    interruptUnfinished() {
      const marked: RunSummary[] = [];
      for (const run of runs.values()) {
        if (run.summary.status !== "running") {
          continue;
        }
        run.summary = { ...run.summary, status: "interrupted" };
        marked.push(structuredClone(run.summary));
      }
      return Promise.resolve(marked);
    },
  };
}

function createRun(runs: Map<string, StoredRun>, header: RunHeader) {
  const { runId, task, startedAt, commit, test, overlayDigest, workflow, origin, failedRun } = header;
  const refusal = headerRefusal(commit, overlayDigest);
  if (refusal) {
    return Promise.reject(refusal);
  }
  if (runs.has(runId)) {
    return Promise.reject(new QuasitError(codes.invalid, "Duplicate run"));
  }
  const summary = runSummary({
    runId,
    task,
    startedAt,
    status: "running",
    ...(commit !== undefined && { commit }),
    ...(test === true && { test }),
    ...(overlayDigest !== undefined && { overlayDigest }),
    ...(workflow !== undefined && { workflow }),
    ...(origin !== undefined && { origin }),
    ...(failedRun !== undefined && { failedRun }),
  });
  runs.set(runId, { summary, events: [] });
  return Promise.resolve();
}

function headerRefusal(commit: unknown, overlayDigest: unknown) {
  if (commit !== undefined && (typeof commit !== "string" || !objectName.test(commit))) {
    return new QuasitError(codes.invalid, "Commit is not a hexadecimal object name");
  }
  if (overlayDigest !== undefined && (typeof overlayDigest !== "string" || !digest.test(overlayDigest))) {
    return new QuasitError(codes.invalid, "Overlay digest is not a hexadecimal SHA-256 digest");
  }
  return undefined;
}
