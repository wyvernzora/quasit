import type { JsonObject } from "@quasit/core";

import type { PollProducer, ScheduleProducer } from "../../changes/automation.js";
import type { SavedConnection, SavedProvider, SavedServer } from "../settings/form.js";

/** All of an automation. Without an ID it is a new one, and what is left out has its default. */
export interface SetAutomation {
  readonly op: "setAutomation";
  readonly automationId?: string;
  readonly name: string;
  /** Without one it is in the default set. */
  readonly setId?: string;
  readonly enabled: boolean;
  readonly taskId: string;
  readonly producer:
    | (Pick<ScheduleProducer, "kind" | "cron"> & { readonly timezone?: string })
    | (Pick<PollProducer, "kind" | "taskId" | "everyMs"> & { readonly settings?: JsonObject });
  readonly input?: JsonObject;
  readonly overlap?: boolean;
}

/** All of a connection. Without an ID it is a new one. One that was removed comes back under its own ID alone. */
export interface SetConnection extends Omit<SavedConnection, "id"> {
  readonly op: "setConnection";
  readonly connectionId?: string;
}

/** All of a provider, which is a new one if there is none of its ID. */
export interface SetProvider extends Omit<SavedProvider, "id"> {
  readonly op: "setProvider";
  readonly providerId: string;
}

/** A new value, and whose it is. Everything that uses it has to say the same. */
export interface SetSecret {
  readonly op: "setSecret";
  readonly name: string;
  readonly account: string | null;
}

export type OperationChange =
  | SetAutomation
  | { readonly op: "switchAutomation"; readonly automationId: string; readonly enabled: boolean }
  | { readonly op: "removeAutomation"; readonly automationId: string }
  | SetConnection
  | { readonly op: "removeConnection"; readonly connectionId: string }
  | SetProvider
  | { readonly op: "removeProvider"; readonly providerId: string }
  | SetSecret
  | { readonly op: "deleteSecret"; readonly name: string }
  | ({ readonly op: "setServer" } & SavedServer);

/**
 * What an operator wants of a change. `configure` may not break an automation that works, and what it lets an
 * automation do anew has to be checked. `restrict` may only take away, which needs no check, and may leave automations
 * blocked.
 */
export type OperationIntent = "configure" | "restrict";

/** A request to change the settings that are live, without the values of its secrets. */
export interface OperationRequest {
  readonly installationId: string;
  /** Decimal text, as the next one is. */
  readonly restoreEpoch: string;
  readonly ownerGeneration: string;
  readonly requestId: string;
  /** The activation that the operator saw. */
  readonly liveId: string;
  readonly intent: OperationIntent;
  /** Each of something else, so their order does not matter. */
  readonly changes: readonly OperationChange[];
}
