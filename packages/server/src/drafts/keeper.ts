import type { Draft, WriteDraftBody } from "@quasit/api";
import type { KeyValueStore } from "@quasit/core";

import { busyCode } from "../deployment/lock.js";
import { oneAtATime } from "../server/one-at-a-time.js";

/**
 * Where the server keeps its one draft, in its key-value store, which it reads and writes only through the stores'
 * `lockedKeyValues`. The key-value tools refuse every namespace with a `/`, so no task can reach this entry.
 */
export const draftEntry = { namespace: "quasit/draft", key: "draft" } as const;

/**
 * The last version given to the draft, kept apart from it. Every write, revert and publish takes the next one, so no
 * version is given twice.
 */
export const lastVersion = { namespace: "quasit/draft-versions", key: "last" } as const;

export type DraftKeeper = ReturnType<typeof draftKeeper>;

const isClean = (draft: Draft) => Object.keys(draft.overlay).length === 0;

/**
 * Read and write the draft in `store`, over the commit `deployed` names now. Reads and writes run one at a time, so a
 * read sees every write asked for before it, and of two writes made on one version exactly one applies. A write or a
 * revert that arrives while `busy` is refused at once with `busyCode` and changes nothing. Asking at arrival is enough:
 * a publish takes the lock before it queues its read of the draft, so a write accepted before the lock was taken is
 * queued ahead of that read, and one that arrives after is refused, so the draft a publish read cannot change under it.
 */
export function draftKeeper(store: KeyValueStore, deployed: () => string, busy: () => boolean) {
  const queue = oneAtATime();
  /** The draft as a caller sees it: a clean draft is on the deployed commit, whatever base it was stored with. */
  const shown = (draft: Draft) => (isClean(draft) ? { ...draft, base: deployed() } : draft);
  /** The draft as stored, clean at version 0 in a store that holds none. */
  async function current(): Promise<Draft> {
    const entry = await store.get(draftEntry.namespace, draftEntry.key);
    return shown((entry?.value as Draft | undefined) ?? { version: 0, base: "", overlay: {} });
  }
  /** Store `draft` under the next version, stored first, so a write that fails in between only skips a number. */
  async function save(draft: Draft) {
    const last = await store.get(lastVersion.namespace, lastVersion.key);
    const version = ((last?.value as number | undefined) ?? 0) + 1;
    await store.set(lastVersion.namespace, lastVersion.key, version);
    const saved: Draft = { ...draft, version };
    await store.set(draftEntry.namespace, draftEntry.key, { ...saved });
    return shown(saved);
  }
  /**
   * Replace the draft's files with `overlay`, keeping its base, or moving it to `base` when given. A `base` that is not
   * the deployed commit is `stale`, and a `version` that is not the stored one `conflict`, which change nothing.
   */
  async function write({ version, overlay, base }: WriteDraftBody) {
    if (base !== undefined && base !== deployed()) {
      return "stale" as const;
    }
    const draft = await current();
    if (draft.version !== version) {
      return "conflict" as const;
    }
    return save({ ...draft, overlay, base: base ?? draft.base });
  }
  /** Run `work` in the queue, unless a publish or a pull holds the workspace as the request arrives. */
  const unlessBusy = <T>(work: () => Promise<T>) => (busy() ? Promise.resolve(busyCode) : queue.run(work));
  return {
    read: () => queue.run(current),
    write: (request: WriteDraftBody) => unlessBusy(() => write(request)),
    /** Revert every file, leaving the draft clean. */
    revert: () => unlessBusy(async () => save({ ...(await current()), overlay: {} })),
    /** Record, for the publish that holds `busy`, that `version` was published as `commit`, now deployed. */
    published: (commit: string, version: number) =>
      queue.run(async () => save({ ...(await current()), overlay: {}, published: { commit, version } })),
  };
}
