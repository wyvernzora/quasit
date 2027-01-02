import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { reviewServer } from "../../support/review-server.js";
import { refusal } from "../../support/saved-api.js";

const { effects } = vi.hoisted(() => ({ effects: [] as (() => unknown)[] }));
vi.mock("react", async original => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => unknown) => {
    effects.push(effect);
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  // What a button with a dialog listens with, among the effects that a test runs.
  vi.stubGlobal("addEventListener", () => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lost = () => Promise.reject(new TypeError("Failed to fetch"));

/** The page with a review that is open, and what its toasts say. */
async function page() {
  const { DraftReview } = await import("../../../src/review/view.js");
  const { publish } = await import("../../../src/review/flight/publish.js");
  const { commandOf } = await import("../../../src/saved/command.js");
  const { look, reviewDraft } = await import("../../../src/review/opened/follow.js");
  const said: string[] = [];
  const shown = { message: "", tasks: 1, automations: ["nightly"], say: (text: string) => said.push(text) };
  const ended = async (work: Promise<unknown>) => {
    await vi.runAllTimersAsync();
    await work;
  };
  await ended(reviewDraft());
  const text = () => textOf(markup(DraftReview, {}));
  return { command: commandOf("publish"), ended, look, publish: () => publish(shown), said, text };
}

/** Publish and press Close, once nobody could tell what came of it. */
async function givenUp({ command, ended, publish }: Awaited<ReturnType<typeof page>>) {
  const unknown = publish();
  await vi.runAllTimersAsync();
  expect(command.state()).toBe("unknown");
  command.giveUp();
  await ended(unknown);
}

const isLive = "Published version 2: 1 task. It is the live version now for nightly.";

test("looks a publication up whose answer was lost, and never tells it as failed", async () => {
  reviewServer({
    publish: server => {
      server.published = true;
      return lost();
    },
  });
  const { ended, publish, said } = await page();
  await ended(publish());
  expect(said).toEqual([isLive]);
});

test("tells a publication that was carried out after it was given up", async () => {
  const server = reviewServer({ publish: lost });
  const review = await page();
  await givenUp(review);
  expect(review.text()).not.toContain("Publish refused");
  expect(review.said).toEqual([]);
  server.published = true;
  await review.ended(review.look());
  expect(review.said).toEqual([isLive]);
});

test("tells one that was carried out before the next was refused for it, and not as refused", async () => {
  let isGivenUp = false;
  const server = reviewServer({ publish: () => (isGivenUp ? refusal(409, "live") : lost()) });
  const review = await page();
  await givenUp(review);
  isGivenUp = true;
  server.published = true;
  await review.ended(review.publish());
  expect(review.said).toEqual([isLive]);
  expect(review.text()).not.toContain("Publish refused");
});

test("says that another version was published since, as soon as the page knows", async () => {
  const server = reviewServer({
    publish: () => {
      const heads = { codeSeq: "2", visibleSeq: "1" };
      Object.assign(server, { published: true, codeSeq: "3" });
      return Response.json({ state: "completed", requestId: "", result: { reviewId: "v1", codeSeq: "2" }, heads });
    },
  });
  const { ended, publish, said } = await page();
  await ended(publish());
  expect(said).toEqual(["Published version 2: 1 task. Another version was published since."]);
});

test("keeps why a publication was refused for somebody who left the screen meanwhile", async () => {
  const server = reviewServer({
    publish: () => {
      server.draftId = "d2";
      return refusal(409, "live");
    },
  });
  const { ended, publish, text } = await page();
  await ended(publish());
  effects.length = 0;
  text();
  // React runs those of a child before those of its parent.
  for (const effect of effects.toReversed()) {
    effect();
  }
  await vi.runAllTimersAsync();
  expect(text()).toContain("Publish refused Something else was published, or the settings were changed");
  expect(server.opened).toBe(1);
});
