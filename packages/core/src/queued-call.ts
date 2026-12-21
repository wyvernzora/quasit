import type { BoundTool } from "./bind-tools.js";
import type { InvocationTrace } from "./record-invocation.js";

/**
 * A call that waited for a slot is traced once. If it runs, its own run is traced with `queuedAt`. If it fails before
 * that, in the queue or just after leaving it, it is traced as started and then failed with its own failure, and with
 * no input, which was never charged. The failure reaches the caller at once. The record is tracked, so the caller
 * finishes only after its history is complete.
 */
export function queuedCall(target: BoundTool, trace: InvocationTrace, track: (work: Promise<unknown>) => unknown) {
  const queuedAt = Date.now();
  const recorded = Promise.withResolvers<unknown>();
  track(recorded.promise);
  let traced = false;
  return {
    child(...[child, input, work]: Parameters<InvocationTrace["child"]>) {
      traced = true;
      recorded.resolve(undefined);
      return trace.child(child, input, work, queuedAt);
    },
    fail(error: unknown) {
      if (traced) return;
      traced = true;
      const work = () => {
        throw error;
      };
      recorded.resolve(trace.child(target, undefined, work, queuedAt));
    },
  };
}
