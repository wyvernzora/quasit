import type { Context, Hono } from "hono";

import type {
  Acknowledgement,
  AcknowledgementRequest,
  Examination as WireExamination,
  ReviewOpened,
} from "@quasit/api/internal";

import { acknowledge, type AcknowledgementOutcome } from "../../saved/review/acknowledge.js";
import { acceptReview } from "../../saved/review/command.js";
import { type Examination, examineReview } from "../../saved/review/examine.js";
import { openReview } from "../../saved/review/open.js";
import type { OpeningOutcome } from "../../saved/review/opened.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures, reviewConflicts, uncheckedFailure } from "./failures.js";
import { wireReport } from "./report.js";
import { bodyInput, bodyOf, pathOf } from "./request.js";
import type { Right, SavedServices } from "./services.js";
import { wireOpened, wireView } from "./wire/review.js";

/** Tells what became of the opening of a review. */
export function toldOpening(c: Context, outcome: OpeningOutcome) {
  switch (outcome.state) {
    case "completed": {
      const { state, requestId, result, isOpen, activationId, heads } = outcome;
      return answer(c, {
        ...{ state, requestId, result: wireOpened(result), isOpen, activationId, heads: wireHeads(heads) },
      } satisfies ReviewOpened);
    }
    case "pending": {
      const { state, requestId, heads } = outcome;
      return answer(c, { state, requestId, heads: wireHeads(heads) }, 202);
    }
    case "conflict": {
      const { requestId, heads } = outcome;
      return refuse(c, { ...failures.stale, requestId, heads: wireHeads(heads) });
    }
    case "refused":
      return refuse(c, failures[outcome.reason]);
  }
}

function toldExamination(c: Context, outcome: Examination) {
  switch (outcome.state) {
    case "finished":
      return answer(c, { state: outcome.state, view: wireView(outcome.view) } satisfies WireExamination);
    case "unfinished": {
      const { state, view, report } = outcome;
      return answer(c, {
        ...{ state, view: wireView(view) },
        ...(report && { report: wireReport(report) }),
      } satisfies WireExamination);
    }
    case "activated":
      return answer(c, { state: outcome.state, activationId: outcome.activationId } satisfies WireExamination);
    case "conflict":
      return refuse(c, reviewConflicts[outcome.reason]);
    case "refused":
      return refuse(c, failures[outcome.reason]);
    case "busy":
      return refuse(c, failures.check_busy);
    case "unavailable":
      return refuse(c, uncheckedFailure(outcome.reason));
  }
}

function toldAcknowledgement(c: Context, outcome: AcknowledgementOutcome) {
  switch (outcome.state) {
    case "acknowledged":
      return answer(c, { state: outcome.state, acknowledged: [...outcome.acknowledged] } satisfies Acknowledgement);
    case "activated":
      return answer(c, { state: outcome.state, activationId: outcome.activationId } satisfies Acknowledgement);
    case "refused":
      return refuse(c, failures[outcome.reason]);
  }
}

const emptyBody = bodyOf("EmptyRequest");
const acknowledgementBody = bodyOf<AcknowledgementRequest>("AcknowledgementRequest");
const examinedPath = pathOf("examineReview");
const acknowledgedPath = pathOf("acknowledgeReview");

const reviewIdIn = ({ reviewId }: ReturnType<typeof examinedPath>) => String(reviewId);

export function reviewRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const { reviewing, reader } = services;
  const { mayPublish, rules } = reviewing;
  // What an examination shows of the candidate is only for who may have it checked.
  const mayExamine: Right = async (...asked) => (await mayPublish(...asked)) && (await rules.mayCheck(...asked));
  const paths = ["/v2/reviews", "/v2/reviews/:reviewId/examine", "/v2/reviews/:reviewId/acknowledgements"] as const;
  app.post(paths[0], allowed(services, mayPublish), async c => {
    const command = await acceptReview(reader, bodyInput(c), c.var.principal);
    return toldOpening(c, await openReview(reviewing, command));
  });
  app.post(paths[1], allowed(services, mayExamine), async c => {
    const reference = { reviewId: reviewIdIn(examinedPath(c)), actor: c.var.principal };
    await emptyBody(reader, c);
    return toldExamination(c, await examineReview(reviewing, reference, c.req.raw.signal));
  });
  app.post(paths[2], allowed(services, mayPublish), async c => {
    const reference = { reviewId: reviewIdIn(acknowledgedPath(c)), actor: c.var.principal };
    const { itemIds } = await acknowledgementBody(reader, c);
    return toldAcknowledgement(c, await acknowledge(reviewing, reference, itemIds));
  });
  return paths.map(path => [path, "POST"]);
}
