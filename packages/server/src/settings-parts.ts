import type { ConnectionGate } from "./connection-gate.js";
import type { Deployed } from "./connection-problems.js";
import type { ServerGate } from "./server-gate.js";
import type { Settings } from "./settings-document.js";

export type SettingsParts = ReturnType<typeof settingsParts>;

/** The parts of the stored settings besides the workflows, each kept by its own gate: the connections and `server`. */
export function settingsParts(connections: ConnectionGate, server: ServerGate) {
  return {
    /**
     * Run on these parts of `settings` over `deployed`, and report what has just broken. `server` comes first, so every
     * notice goes to the failure task of `settings`, and to none while it is broken.
     */
    apply(settings: Settings, deployed: Deployed) {
      server.apply(settings.server, deployed);
      connections.apply(settings.connections, deployed);
    },
    /** The first rule a write from `before` to `after` breaks in these parts over `deployed`, if any. */
    refusal: (before: Settings, after: Settings, deployed: Deployed) =>
      connections.refusal(before.connections, after.connections, deployed) ??
      server.refusal(before.server, after.server, deployed),
    /** What cannot be used now, by path, code and rule, which quote no value. */
    problems: () => [...connections.problems(), ...server.problems()],
  };
}
