import { isDeepStrictEqual } from "node:util";

import type { JsonObject, ToolSource } from "@quasit/core";

import { type Built, lease, settle } from "./connection-lease.js";
import { buildConnection, ConnectionProblem, type Deployed, takenName } from "./connection-problems.js";

interface Slot {
  readonly entry: JsonObject;
  readonly built: Built | ConnectionProblem;
}

/** Stands for a broken connection, so a run that binds one of its tools fails as the connection being unavailable. */
const unavailable = (name: string): ToolSource => ({
  name,
  list: () => Promise.reject(new Error("Broken connection")),
});

const problemsOf = (slots: ReadonlyMap<string, Slot>, deployed: Deployed) =>
  [...slots].flatMap(
    ([name, { built }]) => (built instanceof ConnectionProblem ? built : takenName(name, deployed)) ?? [],
  );

export type ConnectionHolder = ReturnType<typeof connectionHolder>;

/**
 * The connections of the stored settings, built with `env`. An entry that is structurally unchanged keeps what it
 * built. One that is changed or removed is closed once every lease that holds it is released, and at the latest by
 * `close`, so nothing is closed under a run that started with it.
 */
export function connectionHolder(env: Readonly<Record<string, string | undefined>>) {
  let slots = new Map<string, Slot>();
  /** What the last check built for entries the document did not hold, which the next write that holds them takes up. */
  let trial = new Map<string, Slot>();
  const every = new Set<Built>();
  let offered = { using: [] as Built[], sources: [] as ToolSource[], broken: new Set<string>(), names: [] as string[] };
  /**
   * The slot of each entry: the one held or last checked when the entry is structurally unchanged, key order ignored,
   * else a new one. What the last check built and `next` does not take up is closed, as nothing has used it.
   */
  function slotsOf(connections: JsonObject) {
    const next = new Map<string, Slot>();
    for (const [name, value] of Object.entries(connections)) {
      const entry = value as JsonObject;
      const held = [slots.get(name), trial.get(name)].find(slot => slot && isDeepStrictEqual(slot.entry, entry));
      if (held) next.set(name, held);
      else {
        const made = buildConnection(name, entry, env);
        const built = made instanceof ConnectionProblem ? made : { connections: made, users: 0, kept: true };
        next.set(name, { entry, built });
      }
    }
    for (const [name, { built }] of trial)
      if (next.get(name)?.built !== built && !(built instanceof ConnectionProblem))
        void built.connections.close().catch(() => undefined);
    trial = new Map();
    return next;
  }
  return {
    /** Hold the connections offered now until the lease is released. */
    acquire: () => lease(offered.using, offered.sources, offered.broken),
    /** The names of the working connections. */
    names: () => offered.names,
    /** The problems `connections` would have over `deployed`. Changes nothing that runs. */
    problems(connections: JsonObject, deployed: Deployed) {
      const next = slotsOf(connections);
      trial = new Map([...next].filter(([name, slot]) => slots.get(name) !== slot));
      return problemsOf(next, deployed);
    },
    /** Offer the connections of `connections` that work over `deployed` to whatever starts next, and name the rest. */
    apply(connections: JsonObject, deployed: Deployed) {
      // A retired connection is forgotten once it has closed, at the latest by the next apply.
      for (const built of every) void built.closed?.then(() => every.delete(built));
      const next = slotsOf(connections);
      for (const [name, { built }] of slots)
        if (next.get(name)?.built !== built && !(built instanceof ConnectionProblem)) {
          built.kept = false;
          settle(built);
        }
      slots = next;
      const found = problemsOf(next, deployed);
      const broken = new Set(found.map(({ name }) => name));
      const using: Built[] = [];
      const names: string[] = [];
      for (const [name, { built }] of next) {
        if (built instanceof ConnectionProblem) continue;
        every.add(built);
        if (broken.has(name)) continue;
        using.push(built);
        names.push(name);
      }
      const sources = [...using.flatMap(({ connections }) => connections.sources), ...[...broken].map(unavailable)];
      offered = { using, sources, broken, names };
      return found;
    },
    /** Close every connection built, those a check left for the next write included, once the engine has closed. */
    async close() {
      for (const { built } of trial.values()) if (!(built instanceof ConnectionProblem)) every.add(built);
      for (const built of every) built.kept = false;
      await Promise.all([...every].map(built => (built.closed ??= built.connections.close())));
    },
  };
}
