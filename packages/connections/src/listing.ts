/** What a host may tell of why a server did not list its tools. `unavailable` is for what cannot be told apart. */
export type ListingProblem =
  /** No connection to its address could be made. */
  | "unreachable"
  /** It refused whoever asked. */
  | "refused"
  /** It did not answer in time. */
  | "timeout"
  /** What answered there does not speak the protocol of the driver. */
  | "no_answer"
  | "unavailable";

/** Thrown by a driver that can tell why. It holds nothing else, since what a server says can repeat an address or a key. */
export class ListingError extends Error {
  override name = "ListingError";

  constructor(readonly problem: ListingProblem) {
    super("The tools could not be listed: " + problem);
  }
}
