import { isDeepStrictEqual } from "node:util";

import type { JsonObject } from "@quasit/core";

import type { Notifier } from "../runs/failure-notifier.js";
import type { LogEntry } from "../triggers/run.js";

import type { ConnectionHolder } from "./holder.js";
import { bound, type ConnectionProblem, connectionsPath, type Deployed } from "./problems.js";

export type ConnectionGate = ReturnType<typeof connectionGate>;

/**
 * Keep the runs on the connections of the stored settings. A connection that cannot be built with the secrets the
 * server keeps, or whose name the deployed tasks take, is broken: it is not offered, and is logged and notified once
 * when it becomes so.
 */
export function connectionGate(holder: ConnectionHolder, log: (entry: LogEntry) => void, notifier: Notifier) {
  let broken: readonly ConnectionProblem[] = [];
  return {
    /** Offer the connections of `connections` that work over `deployed`, and report each that has just broken. */
    apply(connections: JsonObject, deployed: Deployed) {
      const found = holder.apply(connections, deployed);
      const before = new Set(broken.map(({ name }) => name));
      for (const { name, code } of found) {
        if (before.has(name)) {
          continue;
        }
        log({ level: "error", msg: "connection broken", name, code });
        notifier.send({ event: "connection broken", name, code });
      }
      broken = found;
    },
    /**
     * The rule a write from the connections `before` to `after` breaks over `deployed`, if any: removing a connection
     * that a deployed task binds a tool of, or a connection that is new or changed and would be broken. A broken one
     * sent back unchanged breaks nothing. The secrets `setting` that the write sets count as held.
     */
    refusal(
      before: JsonObject,
      after: JsonObject,
      deployed: Deployed,
      setting: ReadonlyMap<string, string>,
    ): string | undefined {
      const removed = Object.keys(before).find(name => !Object.hasOwn(after, name) && bound(name, deployed.tasks));
      if (removed !== undefined) {
        return `A deployed task binds a tool of the connection at ${connectionsPath}/${removed}`;
      }
      const changed = ({ name }: ConnectionProblem) => !isDeepStrictEqual(before[name], after[name]);
      return holder.problems(after, deployed, setting).find(changed)?.message;
    },
    /** The broken connections, by path, code and rule, which quote no value. */
    problems: () => broken.map(({ path, code, message }) => ({ path, code, message })),
  };
}
