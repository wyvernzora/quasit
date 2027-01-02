import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { buttonTag, markup, textOf } from "../support/markup.js";
import { itemOf, reviewServer, viewOf } from "../support/review-server.js";
import { refusal } from "../support/saved-api.js";
import { savedTask } from "../support/saved-draft.js";

interface Effect {
  readonly run: () => unknown;
  readonly rests: readonly unknown[] | undefined;
}

const { effects } = vi.hoisted(() => ({ effects: [] as Effect[] }));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useEffect: (run: () => unknown, rests?: readonly unknown[]) => {
    effects.push({ run, rests });
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lost = () => Promise.reject(new TypeError("Failed to fetch"));
const off = 'disabled=""';
const boxTag = (html: string) => /<input[^>]*>/.exec(html)?.[0];

/** The page's modules, loaded afresh, and the review as the screen shows it. */
async function page() {
  const { DraftReview } = await import("../../src/review/view.js");
  const { setPending } = await import("../../src/saved/pending.js");
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  const { accept } = await import("../../src/review/opened/accept.js");
  const { publish } = await import("../../src/review/flight/publish.js");
  const actions = await import("../../src/review/opened/follow.js");
  const { commandOf } = await import("../../src/saved/command.js");
  const html = () => markup(DraftReview, {});
  return { ...actions, accept, commandOf, html, publish, refreshWorkspace, setPending, text: () => textOf(html()) };
}

/** Let all that waits for the clock come to its end. */
async function ended(work: Promise<unknown> | undefined) {
  await vi.runAllTimersAsync();
  await work;
}

test("saves what was typed before a review is opened, and opens none of what could not be saved", async () => {
  const server = reviewServer();
  const { reviewDraft, setPending, text } = await page();
  const isSaved = setPending("t1", () => Promise.reject(new Error("Refused")));
  await ended(reviewDraft());
  expect(server.asked).not.toContain("/v2/reviews");
  expect(text()).toContain("Not all that was typed is known to be saved, so it cannot be reviewed yet.");
  isSaved();
  const isSavedNow = setPending("t1", () => {
    server.asked.push("saved");
    isSavedNow();
    return Promise.resolve();
  });
  await ended(reviewDraft());
  expect(server.asked.filter(path => ["saved", "/v2/reviews"].includes(path))).toEqual(["saved", "/v2/reviews"]);
  expect(text()).toContain("Check passed: no errors in route");
});

test("does not wait without an end for a save that nobody could confirm", async () => {
  const server = reviewServer();
  const { reviewDraft, setPending, text } = await page();
  setPending("t1", () => new Promise(() => undefined));
  await ended(reviewDraft());
  expect(server.opened).toBe(0);
  expect(text()).toContain("See the page where it was typed. Try again");
});

test("reviews what was typed while a review was being opened, once somebody comes back", async () => {
  const held = Promise.withResolvers<undefined>();
  const server = reviewServer({ openings: [() => held.promise] });
  const { setPending, showReview } = await page();
  const first = showReview();
  await vi.advanceTimersByTimeAsync(0);
  const isSaved = setPending("t1", () => {
    server.asked.push("saved");
    isSaved();
    return Promise.resolve();
  });
  const second = showReview();
  held.resolve(undefined);
  await ended(Promise.all([first, second]));
  const order = server.asked.filter(path => ["saved", "/v2/reviews"].includes(path));
  expect(order).toEqual(["/v2/reviews", "saved", "/v2/reviews"]);
});

test("lets somebody leave an opening that nobody could confirm, and opens another", async () => {
  const server = reviewServer({ openings: [lost, lost, lost, lost] });
  const { opening, reviewDraft, text } = await page();
  const work = reviewDraft();
  await vi.runAllTimersAsync();
  expect(text()).toContain("It is not known whether the review was opened. Ask again Open another");
  opening.giveUp();
  await ended(work);
  expect(server.opened).toBe(1);
  expect(text()).toContain("Check passed");
});

test("asks a server that is busy or late again, and never tells it as failed", async () => {
  const unclear = [() => refusal(503), () => refusal(504), lost];
  reviewServer({ looks: [...unclear, ...unclear, () => refusal(503)] });
  const { look, reviewDraft, text } = await page();
  await ended(reviewDraft());
  expect(text()).toContain("The server is busy, and has not ended the check yet. Check again");
  expect(text()).not.toContain("could not be read");
  await ended(look());
  expect(text()).toContain("Check passed: no errors in route");
});

test("has each thing that nobody could find out accepted before Publish is on", async () => {
  reviewServer({ view: viewOf({ required: [itemOf("one"), itemOf("two")] }) });
  const { accept, html, reviewDraft, text } = await page();
  await ended(reviewDraft());
  expect(text()).toContain("mail/send-one in route, as one.");
  await accept("one");
  expect([...html().matchAll(/<input[^>]*>/g)].map(([tag]) => tag.includes("checked"))).toEqual([true, false]);
  expect(buttonTag(html(), "Publish")).toContain(off);
  await accept("two");
  expect(buttonTag(html(), "Publish")).not.toContain(off);
});

test("has an open review tell another name of a task without a request for it", async () => {
  const changes = { ...viewOf().changes, tasks: [{ taskId: "t1", before: "0", after: "1", fields: [] }] };
  const server = reviewServer({ view: viewOf({ changes }) });
  server.tasks = [savedTask({ name: "route" })];
  const { html, refreshWorkspace, reviewDraft, text } = await page();
  const { draft } = await import("../../src/saved/members.js");
  const readAgain = async () => {
    await refreshWorkspace();
    await draft.refresh();
  };
  /** The effects of the screen as it is now, of which React runs again those that rest on something else. */
  const drawn = () => {
    effects.length = 0;
    html();
    return [...effects];
  };
  await ended(reviewDraft());
  await readAgain();
  expect(text()).toContain("Changed tasks route Drop changes Drop the whole draft… Check");
  const asked = () => server.asked.filter(path => path.startsWith("/v2/reviews"));
  const askedBefore = asked();
  const before = drawn();
  server.tasks = [savedTask({ name: "triage", setId: "ops" })];
  server.labelSeq = "2";
  await readAgain();
  for (const [index, { run, rests }] of drawn().entries()) {
    if (rests?.some((each, at) => each !== before[index]?.rests?.[at])) {
      run();
    }
  }
  await vi.advanceTimersByTimeAsync(1_000);
  expect(text()).toContain(
    "Changed tasks ops/triage Called route when the live version was published. Drop changes Drop the whole draft… Check",
  );
  expect(asked()).toEqual(askedBefore);
});

test("says which automation the changes break and why, and has Publish off", async () => {
  const broken = [{ code: "input_refused", kind: "task", id: "t1", automationId: "nightly" }] as const;
  const automations = { changed: ["nightly"], broken: [...broken], blocked: [] };
  const view = viewOf({ automations, required: [itemOf("one")] });
  reviewServer({ looks: [() => Response.json({ state: "unfinished", view })] });
  const { html, reviewDraft, text } = await page();
  await ended(reviewDraft());
  expect(text()).toContain("nightly could not start any more: The task does not take this input (route).");
  expect(buttonTag(html(), "Publish")).toContain(off);
  expect(boxTag(html())).toContain(off);
  expect(text()).toContain("They can be accepted once nothing else stands against the changes.");
});

test("says nothing of which automations run what changes, if none does anything else", async () => {
  const owned = { caseId: "k1", versionId: "1", taskId: "t1", name: "refund" };
  const cases = [{ caseId: "k1", before: null, after: owned, fields: [] }];
  reviewServer({ view: viewOf({ changes: { tasks: [], cases, callers: [], unselected: [], names: [] } }) });
  const { reviewDraft, text } = await page();
  await ended(reviewDraft());
  expect(text()).toContain("Publish No automation does anything else once this is published.");
});

test("has Publish and the boxes off from a check that could not be read until one is", async () => {
  const shown = () => Response.json({ state: "finished", view: viewOf({ required: [itemOf("one")] }) });
  const held = Promise.withResolvers<Response>();
  reviewServer({ looks: [shown, () => refusal(500), () => held.promise] });
  const { accept, html, look, reviewDraft, text } = await page();
  await ended(reviewDraft());
  await accept("one");
  await ended(look());
  expect(text()).toContain("The check could not be read: The server failed. Its log says why. Try again");
  expect(buttonTag(html(), "Publish")).toContain(off);
  const again = look();
  await vi.runAllTimersAsync();
  expect(buttonTag(html(), "Publish")).toContain(off);
  expect(boxTag(html())).toContain(off);
  held.resolve(shown());
  await ended(again);
  expect(buttonTag(html(), "Publish")).not.toContain(off);
  expect(boxTag(html())).not.toContain(off);
});

test.each([
  [409, "review_expired", "The time of this review is over."],
  [409, "context", "The settings, a secret, a connection or its tools changed since this review was opened."],
  [422, "report_too_large", "The check finds more than one answer can have. The draft has to become smaller first."],
])("offers a new review once one is of no use any more: %i %s", async (status, reason, text) => {
  const view = viewOf({ required: [itemOf("one")] });
  const shown = () => Response.json({ state: "finished", view });
  const server = reviewServer({ looks: [shown, () => refusal(status, reason)], view });
  const review = await page();
  await ended(review.reviewDraft());
  await review.accept("one");
  await ended(review.look());
  expect(review.text()).toContain(text + " Review again");
  expect(buttonTag(review.html(), "Publish")).toContain(off);
  expect(boxTag(review.html())).toContain(off);
  await ended(review.reviewDraft());
  expect(server.opened).toBe(2);
  await review.accept("one");
  expect(buttonTag(review.html(), "Publish")).not.toContain(off);
});

test("keeps the review that is open after a later save, and says that the draft has newer changes", async () => {
  const server = reviewServer();
  const { followHeads, html, refreshWorkspace, reviewDraft, showReview, text } = await page();
  await ended(reviewDraft());
  expect(text()).not.toContain("newer changes");
  server.draftId = "d2";
  await refreshWorkspace();
  await ended(followHeads());
  expect(text()).toContain("The draft has newer changes, which this review does not have. Review again");
  expect(buttonTag(html(), "Publish")).not.toContain(off);
  expect(server.opened).toBe(1);
  await ended(showReview());
  await ended(showReview());
  expect(server.opened).toBe(2);
});

test("keeps a refusal that needs no other review until something typed is not in the review", async () => {
  const server = reviewServer({ publish: () => refusal(400, "message_too_long") });
  const { publish, refreshWorkspace, reviewDraft, setPending, showReview, text } = await page();
  await ended(reviewDraft());
  await ended(publish({ message: "", tasks: 1, automations: [], say: () => undefined }));
  server.draftId = "d2";
  await refreshWorkspace();
  await ended(showReview());
  expect([server.opened, text()]).toEqual([1, expect.stringContaining("Publish refused")]);
  const isSaved = setPending("t1", () => {
    isSaved();
    return Promise.resolve();
  });
  await ended(showReview());
  expect([server.opened, text()]).toEqual([2, expect.not.stringContaining("Publish refused")]);
});

test("keeps that a review has expired when the refusal of its publication comes after that", async () => {
  const held = Promise.withResolvers<undefined>();
  reviewServer({
    looks: [() => Response.json({ state: "finished", view: viewOf() }), () => refusal(409, "review_expired")],
    publish: () => held.promise.then(() => refusal(400, "message_too_long")),
  });
  const { look, publish, reviewDraft, text } = await page();
  await ended(reviewDraft());
  const published = publish({ message: "", tasks: 1, automations: [], say: () => undefined });
  await ended(look());
  held.resolve(undefined);
  await ended(published);
  expect(text()).toContain("Review the draft again to publish it.");
});
