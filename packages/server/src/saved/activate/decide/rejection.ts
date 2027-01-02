/**
 * Why a change is not made. It names things by their IDs, quotes nothing of what was written, and is never logged.
 */
export interface Rejection {
  readonly code: string;
  readonly kind?: "automation" | "connection" | "provider" | "secret" | "task" | "server";
  /** The ID of what is at fault, or the name of a secret. */
  readonly id?: string;
  /** The tool of the connection that may not be called. */
  readonly tool?: string;
  /** The enabled automation that would be broken by it, or null for the failure task. */
  readonly automationId?: string | null;
  /** The change of the request that is at fault or that makes what is, by its place. */
  readonly change?: number;
}

/** With the place of the change that would have made something, whose ID its sender cannot know. */
export function withChanges(rejections: readonly Rejection[], newIds: readonly string[]): readonly Rejection[] {
  return rejections.map(rejection => {
    const at = newIds.findIndex(id => id === rejection.automationId || id === rejection.id);
    return at < 0 ? rejection : { ...rejection, change: at };
  });
}
