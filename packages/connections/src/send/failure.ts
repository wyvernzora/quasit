/**
 * The request was written, and no answer to it came that can be used. Whether the server acted on it is not known. A
 * request that `send` rejects with anything else was not written, not even its first byte.
 */
export class UnansweredError extends Error {
  override name = "UnansweredError";

  /** Tells what Node says went wrong, without the error itself, which can hold bytes that the server sent. */
  constructor(problem: unknown) {
    super(problem instanceof Error ? problem.message : "The request was given up");
  }
}
