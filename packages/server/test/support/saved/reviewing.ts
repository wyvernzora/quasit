import { BodyReader } from "../../../src/saved/input/reader.js";
import { acceptPublication } from "../../../src/saved/publish/command.js";
import { acceptReview } from "../../../src/saved/review/command.js";

import { producer } from "./body-streams.js";

const bodyOf = (sent: unknown) => ({
  signal: new AbortController().signal,
  stream: producer([JSON.stringify(sent)]).stream,
});

/** Accept a request as a client could send it. */
export const acceptReviewOf = (sent: unknown, principal = "ann") =>
  acceptReview(new BodyReader(), bodyOf(sent), principal);
export const acceptPublicationOf = (sent: unknown, principal = "ann") =>
  acceptPublication(new BodyReader(), bodyOf(sent), principal);
