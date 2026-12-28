import type { ConnectionGate } from "../connections/gate.js";
import type { Deployed } from "../connections/problems.js";

import type { ServerGate } from "./server-gate.js";
import type { Settings } from "./document.js";

export type SettingsParts = ReturnType<typeof settingsParts>;

/** The parts of the stored settings besides the workflows, each kept by its own gate: the connections and `server`. */
export function settingsParts(connections: ConnectionGate, server: ServerGate) {
  /** The settings and the tasks these parts run on now. */
  let last: { settings: Settings; deployed: Deployed } | undefined;
  return {
    /**
     * Run on these parts of `settings` over `deployed`, and report what has just broken. `server` comes first, so every
     * notice goes to the failure task of `settings`, and to none while it is broken.
     */
    apply(settings: Settings, deployed: Deployed) {
      last = { settings, deployed };
      server.apply(settings.server, deployed);
      connections.apply(settings.connections, deployed);
    },
    /**
     * Run on the connections of the settings and over the tasks the server runs now again, so each whose secret answers
     * otherwise is built again, and report what has just broken. Reads nothing, so it cannot fail.
     */
    reconnect() {
      if (last) {
        connections.apply(last.settings.connections, last.deployed);
      }
    },
    /**
     * The first rule a write from `before` to `after` breaks in these parts over `deployed`, if any, with the secrets
     * `setting` that it sets counted as held.
     */
    refusal: (before: Settings, after: Settings, deployed: Deployed, setting: ReadonlyMap<string, string>) =>
      connections.refusal(before.connections, after.connections, deployed, setting) ??
      server.refusal(before.server, after.server, deployed),
    /** What cannot be used now, by path, code and rule, which quote no value. */
    problems: () => [...connections.problems(), ...server.problems()],
  };
}
