import type { CommitIdentity } from "@quasit/catalog";
import type { Json, TaskLimits } from "@quasit/core";

import { captureOf, fields, limits, maxSessionsOf, onFailureOf, publisher } from "./server-fields.js";

/** What `server` of a settings document holds, each setting it leaves out at its default. */
export interface ServerSettings {
  /**
   * Ceilings for every run. A manifest can only lower them for its subtree, except `maxConcurrency`, which it sets
   * for its own invocation alone.
   */
  readonly limits: Readonly<Partial<TaskLimits>>;
  readonly captureConversation: boolean;
  /** The inference driver's cap on concurrent sessions for the whole process. Unset keeps the driver's default. */
  readonly maxSessions?: number;
  /** The task that is run to report a failure. Unset reports nothing. */
  readonly onFailure?: string;
  /** Who each commit a publish writes names as its author and committer. Unset is `defaultPublisher`. */
  readonly publisher?: CommitIdentity;
}

/** The author and committer of a published commit when the settings name none. */
export const defaultPublisher: CommitIdentity = { name: "Quasit", email: "quasit@localhost" };

/**
 * Check `server` of a settings document by shape alone, whether its failure task exists aside. Every path in an error
 * starts with `base`, the object's JSON Pointer.
 */
export function serverSettings(value: Json, base: string): ServerSettings {
  const data = fields(value, base || "/", ["limits", "captureConversation", "maxSessions", "onFailure", "publisher"]);
  const capture = captureOf(data, base);
  const maxSessions = maxSessionsOf(data, base);
  const onFailure = onFailureOf(data, base);
  return {
    limits: data.limits === undefined ? {} : limits(data.limits, base),
    captureConversation: capture,
    ...(maxSessions !== undefined && { maxSessions }),
    ...(onFailure !== undefined && { onFailure }),
    ...(data.publisher !== undefined && { publisher: publisher(data.publisher, base) }),
  };
}
