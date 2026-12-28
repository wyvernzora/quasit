import type { JsonObject, KeyValueStore } from "@quasit/core";

/**
 * Where the server keeps its drafts, one entry per draft under its name, in its key-value store, which it reads and
 * writes only through the stores' `lockedKeyValues`. The key-value tools refuse every namespace with a `/`, so no task
 * can reach these entries.
 */
export const draftsNamespace = "quasit/drafts";

/**
 * The last version given to any draft, kept apart from the drafts so that a listing does not read it. Every write takes
 * the next one, so no version is given twice, to any draft, even after a draft is deleted and created again.
 */
export const lastVersion = { namespace: "quasit/draft-versions", key: "last" } as const;

/** The most drafts the server keeps, so that a listing reads them all at once. */
export const maxDrafts = 64;

/**
 * A draft: its version, a number no other write has been given, which grows with every write but not by one, the full
 * object name of the commit the server ran when it was created, its overlay as it was received, each path to a file's
 * text or to `null`, and when it was created and last written, in milliseconds since the Unix epoch.
 */
export interface StoredDraft extends JsonObject {
  version: number;
  base: string;
  overlay: JsonObject;
  createdAt: number;
  updatedAt: number;
}

export type DraftsKeeper = ReturnType<typeof draftsKeeper>;

/** Read, write and delete the drafts in `store`. Writes and deletions run one at a time, in one line for all drafts. */
export function draftsKeeper(store: KeyValueStore) {
  let queue: Promise<unknown> = Promise.resolve();
  function queued<T>(work: () => Promise<T>) {
    const done = queue.then(work);
    queue = done.catch(() => undefined);
    return done;
  }
  async function read(name: string) {
    const entry = await store.get(draftsNamespace, name);
    return entry && (entry.value as StoredDraft);
  }
  /** Every draft by name, in name order. */
  async function list() {
    const entries = await store.list(draftsNamespace, { limit: maxDrafts });
    return entries.map(({ key, value }) => ({ name: key, ...(value as StoredDraft) }));
  }
  return {
    read,
    list,
    /**
     * Store `overlay` under a new version if `version` is the one stored now, 0 for a draft that does not exist, which
     * is then created on `base`; an existing draft keeps its creation time, and its own base unless `rebase` moves it
     * to `base`. Every write sets the time it was last written. Otherwise change nothing and resolve `conflict`, or
     * `limit` when it would create one draft more than `maxDrafts`. Each write reads the draft after the one before it has ended, so of two writes made
     * on one version, exactly one applies. The new last version is stored before the draft, so a write that fails in
     * between only skips a number.
     */
    write(name: string, version: number, overlay: JsonObject, base: string, rebase = false) {
      return queued(async () => {
        const stored = await read(name);
        if ((stored?.version ?? 0) !== version) return "conflict" as const;
        if (!stored && (await list()).length >= maxDrafts) return "limit" as const;
        const last = await store.get(lastVersion.namespace, lastVersion.key);
        const next = ((last?.value as number | undefined) ?? 0) + 1;
        await store.set(lastVersion.namespace, lastVersion.key, next);
        const now = Date.now();
        const createdAt = stored?.createdAt ?? now;
        const draft: StoredDraft = {
          version: next,
          base: rebase ? base : (stored?.base ?? base),
          overlay,
          createdAt,
          updatedAt: now,
        };
        await store.set(draftsNamespace, name, draft);
        return draft;
      });
    },
    /** Delete the draft, only at `version` when one is given, resolving whether it was deleted. */
    delete(name: string, version?: number) {
      return queued(async () => {
        const stored = await read(name);
        if (!stored || (version !== undefined && stored.version !== version)) return false;
        await store.delete(draftsNamespace, name);
        return true;
      });
    },
  };
}
