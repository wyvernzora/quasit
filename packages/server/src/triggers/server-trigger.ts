import type { Cron } from "croner";

import type { Json, JsonObject } from "@quasit/core";

interface Identity {
  /** The workflow's ID, which names the trigger in log lines, notices and metrics and keys its overlap state. */
  readonly id: string;
  /** The workflow's name, which every line and run header names too. Only the scheduler changes it, for a rename. */
  name: string;
  /** The task each run starts. */
  readonly task: string;
  /** The workflow's fixed input, which each run receives with the items. */
  readonly input: JsonObject;
  readonly overlap: boolean;
  /**
   * Everything the trigger was built from but its name, as checked, so that a replacement keeps a trigger that is
   * unchanged. It is compared by structure, so neither the order of keys nor a default spelled out changes it.
   */
  readonly config: Json;
}

/** A trigger whose source is a task, which the scheduler polls every `everyMs`. */
export interface PolledTrigger extends Identity {
  readonly source: string;
  readonly everyMs: number;
  readonly settings: JsonObject;
  /** Where its cursor is stored: the workflow's ID and the source, so another source never gets this one's cursor. */
  readonly stateKey: string;
}

/** A trigger on the builtin `schedule` source, which starts a run at each time its expression names. */
export interface ScheduleTrigger extends Identity {
  readonly schedule: Cron;
}

export type ServerTrigger = PolledTrigger | ScheduleTrigger;
