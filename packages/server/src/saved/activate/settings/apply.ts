import type { OperationChange, OperationRequest, SetConnection, SetAutomation } from "../command/request.js";
import { defaultZone } from "../../../triggers/schedule-settings.js";
import type { ObjectId } from "../../identity/ids.js";

import type { SavedConnection, SavedProducer, SavedProvider, SavedSettings, SavedAutomation } from "./form.js";

/** What is there besides the settings that a change can be about. */
export interface KnownState {
  /** The names of the secrets that have a value. */
  readonly held: ReadonlySet<string>;
  /** The automations and connections that were removed, under whose IDs they can come back. */
  readonly automationIds: ReadonlySet<string>;
  readonly connectionIds: ReadonlySet<string>;
  /** The sets that there are, by their IDs. */
  readonly sets: ReadonlySet<string>;
}

/** What the changes of one request come to, none of which is decided yet. */
export interface AppliedChanges {
  readonly settings: SavedSettings;
  /** The names of the secrets that have a value afterwards. */
  readonly held: ReadonlySet<string>;
  /** The secrets that get another value, with the account that the operator says it is of. */
  readonly set: ReadonlyMap<string, string | null>;
  readonly deleted: readonly string[];
}

/** A change that cannot be made of what is live, by its place among those of the request. */
export interface ChangeFault {
  readonly code: "unknown_automation" | "unknown_connection" | "unknown_provider" | "unknown_secret";
  readonly change: number;
}

function producerOf({ producer }: SetAutomation): SavedProducer {
  if (producer.kind === "schedule") {
    return { kind: producer.kind, cron: producer.cron, timezone: producer.timezone ?? defaultZone };
  }
  const { kind, taskId, everyMs, settings = {} } = producer;
  return { kind, taskId, everyMs, settings };
}

const automationOf = (id: string, change: SetAutomation): SavedAutomation => ({
  ...{ id, name: change.name, setId: change.setId ?? null, enabled: change.enabled, taskId: change.taskId },
  ...{ producer: producerOf(change), input: change.input ?? {}, overlap: change.overlap ?? false },
});

const connectionOf = (id: string, { name, driver, address, auth, tools }: SetConnection): SavedConnection => ({
  ...{ id: id as ObjectId, name, driver, address, auth, tools },
});

/** The settings while changes are made to them. */
class Draft {
  readonly automations: Map<string, SavedAutomation>;
  readonly connections: Map<string, SavedConnection>;
  readonly providers: Map<string, SavedProvider>;
  readonly held: Set<string>;
  readonly set = new Map<string, string | null>();
  readonly deleted: string[] = [];
  readonly #known: KnownState;
  #server: SavedSettings["server"];

  constructor({ automations, connections, providers, server }: SavedSettings, known: KnownState) {
    this.automations = new Map(automations.map(one => [one.id, one]));
    this.connections = new Map<string, SavedConnection>(connections.map(one => [one.id, one]));
    this.providers = new Map(providers.map(one => [one.id, one]));
    this.held = new Set(known.held);
    this.#known = known;
    this.#server = server;
  }

  /** Answers why the change cannot be made, or nothing once it is. */
  apply(change: OperationChange, newId: string): ChangeFault["code"] | undefined {
    switch (change.op) {
      case "setAutomation":
      case "switchAutomation":
      case "removeAutomation":
        return this.#changeAutomation(change, newId);
      case "setConnection":
      case "removeConnection":
        return this.#changeConnection(change, newId);
      default:
        return this.#changeNamed(change);
    }
  }

  /** Change what the request names itself, so that nothing of it gets a new ID. */
  #changeNamed(change: Exclude<OperationChange, { op: `${string}Automation` | `${string}Connection` }>) {
    switch (change.op) {
      case "setProvider": {
        const { providerId: id, address, models, auth } = change;
        this.providers.set(id, { id, address, models, auth });
        return undefined;
      }
      case "removeProvider":
        return this.providers.delete(change.providerId) ? undefined : "unknown_provider";
      case "setSecret":
        this.set.set(change.name, change.account);
        this.held.add(change.name);
        return undefined;
      case "deleteSecret":
        this.deleted.push(change.name);
        return this.held.delete(change.name) ? undefined : "unknown_secret";
      case "setServer": {
        const { limits, captureConversation, maxSessions, failureTaskId } = change;
        this.#server = { limits, captureConversation, maxSessions, failureTaskId };
        return undefined;
      }
    }
  }

  #changeAutomation(change: Extract<OperationChange, { op: `${string}Automation` }>, newId: string) {
    const { automationId: id = newId } = change;
    const present = this.automations.get(id);
    if (change.op === "setAutomation") {
      if (!present && id !== newId && !this.#known.automationIds.has(id)) {
        return "unknown_automation";
      }
      this.automations.set(id, automationOf(id, change));
      return undefined;
    }
    if (!present) {
      return "unknown_automation";
    }
    if (change.op === "switchAutomation") {
      this.automations.set(id, { ...present, enabled: change.enabled });
    } else {
      this.automations.delete(id);
    }
    return undefined;
  }

  #changeConnection(change: Extract<OperationChange, { op: `${string}Connection` }>, newId: string) {
    const { connectionId: id = newId } = change;
    if (change.op === "removeConnection") {
      return this.connections.delete(id) ? undefined : "unknown_connection";
    }
    if (!this.connections.has(id) && id !== newId && !this.#known.connectionIds.has(id)) {
      return "unknown_connection";
    }
    this.connections.set(id, connectionOf(id, change));
    return undefined;
  }

  settled(): AppliedChanges {
    const settings = {
      automations: [...this.automations.values()],
      connections: [...this.connections.values()],
      providers: [...this.providers.values()],
      server: this.#server,
    };
    return { settings, held: this.held, set: this.set, deleted: this.deleted };
  }
}

/** The settings after the changes of a request, or which of these cannot be made. It changes nothing that is given. */
export function applyChanges(
  settings: SavedSettings,
  { request, newIds }: { readonly request: Pick<OperationRequest, "changes">; readonly newIds: readonly string[] },
  known: KnownState,
): AppliedChanges | { readonly faults: readonly ChangeFault[] } {
  const draft = new Draft(settings, known);
  const faults = request.changes.flatMap((change, index): ChangeFault[] => {
    const code = draft.apply(change, newIds[index] ?? "");
    return code ? [{ code, change: index }] : [];
  });
  return faults.length > 0 ? { faults } : draft.settled();
}
