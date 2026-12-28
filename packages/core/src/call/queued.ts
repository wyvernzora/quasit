import type { BoundTool } from "../bind/tools.js";
import type { JsonObject } from "../json.js";
import type { InvocationTrace } from "../history/record.js";

/**
 * A call that waited for a slot is traced once. If it runs, its own run is traced with `queuedAt`. If it fails before
 * that, in the queue or just after leaving it, it is traced as started, with the input it was charged for when it
 * was made, and then failed with its own failure. A child task call whose input its callee's own `maxBytes` cannot
 * hold never waits, so that input is never here. The failure reaches the caller at once. The record is tracked, so the
 * caller finishes only after its history is complete.
 */
export function queuedCall(
  target: BoundTool,
  input: JsonObject,
  trace: InvocationTrace,
  track: (work: Promise<unknown>) => unknown,
) {
  const queuedAt = Date.now();
  // Its place among its caller's calls is the one it had when it was made, whatever is recorded while it waits.
  const position = trace.position();
  const recorded = Promise.withResolvers<unknown>();
  track(recorded.promise);
  let traced = false;
  return {
    child(...[child, input, work]: Parameters<InvocationTrace["child"]>) {
      traced = true;
      recorded.resolve(undefined);
      return trace.child(child, input, work, { queuedAt, position });
    },
    fail(error: unknown) {
      if (traced) {
        return;
      }
      traced = true;
      const work = () => {
        throw error;
      };
      recorded.resolve(trace.child(target, input, work, { queuedAt, position }));
    },
  };
}
