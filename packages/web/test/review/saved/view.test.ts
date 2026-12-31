import { expect, it } from "vitest";

import { SavedReviewView } from "../../../src/review/saved/view.js";
import type { ReviewStanding } from "../../../src/review/saved/standing.js";
import { buttonTag, markup, textOf } from "../../support/markup.js";
import {
  completed,
  observedAt,
  pending,
  published,
  publishedAgain,
  review,
  savedTwice,
} from "../../support/saved-review.js";

const ignore = () => undefined;

const view = (more: Partial<ReviewStanding> = {}) =>
  markup(SavedReviewView, {
    ...{ review, heads: savedTwice, now: observedAt },
    ...{ onPublish: ignore, onReviewDraft: ignore, onAskReceipt: ignore },
    ...more,
  });

/** The text of each region, by its accessible name. */
const regions = (html: string) =>
  Object.fromEntries(
    [...html.matchAll(/role="region" aria-label="([^"]*)"[^>]*>(.*?)(?=<div[^>]*role="region"|$)/g)].map(
      ([, name = "", inner = ""]) => [name, textOf(inner)],
    ),
  );

it("shows the reviewed revision apart from a newer Draft", () => {
  const html = view();
  const { "Selected review": selected, Now: now } = regions(html);
  expect(selected).toContain("Revision d41 Compared with Live a40");
  expect(selected).toContain("Check passed");
  expect(selected).not.toContain("d43");
  expect(now).toContain("Draft d43 Live a40");
  expect(now).toContain("The review does not cover d43.");
  expect(html).toContain('<time dateTime="2027-01-15T09:00:00.000Z">');
  expect(buttonTag(html, "Publish d41")).not.toContain('disabled=""');
});

it.each<[string, Partial<ReviewStanding>, string]>([
  ["has expired", { now: review.expiresAt }, "This review has expired."],
  ["was made against another Live", { heads: publishedAgain }, "Live changed from a40 to a46 since this review."],
])("asks for a new review and keeps the Draft when the review %s", (_, more, reason) => {
  const html = view(more);
  const draft = (more.heads ?? savedTwice).draftId;
  expect(textOf(html)).toContain(`${reason} Review again before you publish. The Draft ${draft} keeps its edits.`);
  const publish = buttonTag(html, "Publish d41");
  expect(publish).toContain('disabled=""');
  const reasonId = /aria-describedby="([^"]*)"/.exec(publish ?? "")?.[1] ?? "none";
  expect(html).toMatch(new RegExp(`id="${reasonId}"[^>]*>${reason}`));
  expect(buttonTag(html, `Review Draft ${draft}`)).toBeDefined();
});

it("does not offer to publish what the server's check refused", () => {
  const html = view({ review: { ...review, check: { state: "failed" } } });
  expect(textOf(html)).toContain("Check failed");
  expect(buttonTag(html, "Publish d41")).toContain('disabled=""');
});

it("shows what a recovered receipt published and keeps the newer Draft", () => {
  const first = view({ heads: published, receipt: completed });
  expect(regions(first)).toMatchObject({
    Now: expect.stringContaining("Draft d43 Live a44") as string,
    Publication: expect.stringContaining("Review v41 published d41 as Live a44.") as string,
  });
  expect(regions(first).Publication).toContain("The Draft is d43. It is kept, and this receipt does not cover it.");
  expect(buttonTag(first, "Publish d41")).toContain('disabled=""');
  expect(textOf(first)).not.toContain("Review again");

  const later = regions(view({ heads: publishedAgain, receipt: completed }));
  expect(later.Publication).toContain("Review v41 published d41 as Live a44.");
  expect(later.Publication).toContain("Live is now a46. The Draft is d45.");
});

it("leaves a pending publication unresolved and only asks for its receipt", () => {
  const html = view({ receipt: pending });
  expect(regions(html).Publication).toContain(
    "Request w43.n6 is not settled. It may have been published or not. Ask for its receipt",
  );
  expect(buttonTag(html, "Publish d41")).toContain('disabled=""');
});
