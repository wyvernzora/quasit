/**
 * The request of a call was sent and no whole answer to it came, so nobody knows whether its server acted on it. The
 * run can record no end of that call, and ends as one that is found with a call that has no result.
 */
export class LostAnswerError extends Error {
  override name = "LostAnswerError";
}
