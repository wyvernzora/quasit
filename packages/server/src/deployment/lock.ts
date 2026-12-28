/** The code of a request refused because a publish or a pull holds the workspace; the request can be sent again. */
export const busyCode = "workspace_busy";

/** Why a request was refused with `busyCode`. */
export const busyReason = "A publish or a pull is under way";

/**
 * The lock a publish holds from the moment it is accepted until it has deployed or been refused, and a pull for as
 * long as it runs. While it is held, a draft write, a revert, a publish and a pull are refused at once, never queued.
 * It is released however the work that holds it settles.
 *
 * ponytail: held in this process, since the server runs as one process on one host. More than one process sharing a
 * repository and a store would need a lease in the store instead.
 */
export function workspaceLock() {
  let held = false;
  return {
    held: () => held,
    /** Run `work` holding the lock, or answer `busyCode` at once while it is held. */
    hold<T>(work: () => Promise<T>): Promise<T> | typeof busyCode {
      if (held) {
        return busyCode;
      }
      held = true;
      return Promise.resolve()
        .then(work)
        .finally(() => {
          held = false;
        });
    },
  };
}

export type WorkspaceLock = ReturnType<typeof workspaceLock>;
