/** The notification by which a client tells its server that it no longer waits for a request. */
export const cancelledMethod = "notifications/cancelled";

/**
 * Which requests of one session its server is to be told of when they are cancelled: those that were written and have
 * not ended. Each is told of once. The notification goes out on its own, some time after the request was ended on this
 * side.
 */
export class CancellableRequests {
  readonly #open = new Set<unknown>();
  readonly #untold = new Set<unknown>();

  wasWritten(id: unknown) {
    this.#open.add(id);
  }

  /** The server has answered the request, or lost it. */
  hasEnded(id: unknown) {
    this.#open.delete(id);
  }

  /** Nobody waits for the request any more. What ends it after this does not count as its end. */
  cancel(id: unknown) {
    if (this.#open.delete(id)) {
      this.#untold.add(id);
    }
  }

  /** Whether the server is still to be told of the request, which the caller then does. */
  tell(id: unknown) {
    return this.#untold.delete(id);
  }
}
