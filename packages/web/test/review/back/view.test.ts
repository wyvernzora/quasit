import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { reviewServer, viewOf } from "../../support/review-server.js";
import { refusal } from "../../support/saved-api.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const address = "#go-back/a0?task=t1";
const lost = () => Promise.reject(new TypeError("Failed to fetch"));

/** The page's modules, loaded afresh, and both screens as they are now. */
async function page() {
  const { DraftReview } = await import("../../../src/review/view.js");
  const { GoBackReview } = await import("../../../src/review/back/view.js");
  const { publish } = await import("../../../src/review/flight/publish.js");
  const { commandOf } = await import("../../../src/saved/command.js");
  const { setPending } = await import("../../../src/saved/pending.js");
  const { look, showReview } = await import("../../../src/review/opened/follow.js");
  const at = { hash: address, replace: (hash: string) => (at.hash = hash) };
  vi.stubGlobal("location", at);
  const said: string[] = [];
  const shown = { message: "", tasks: 1, automations: [], say: (text: string) => said.push(text) };
  return {
    ...{ at, look, setPending, said, command: commandOf("publish") },
    draft: () => textOf(markup(DraftReview, {})),
    earlier: () => textOf(markup(GoBackReview, { activationId: "a0", taskId: "t1" })),
    goBack: () => publish({ ...shown, earlier: "version 1" }),
    show: async (targetId: string | null) => {
      const work = showReview(targetId);
      await vi.runAllTimersAsync();
      await work;
    },
    showReview,
  };
}

test("shows on each screen the review of what it is of, whichever was open before, and saves for the draft alone", async () => {
  const server = reviewServer();
  const { draft, earlier, setPending, show } = await page();
  const save = vi.fn(() => {
    isSaved();
    return Promise.resolve();
  });
  await show(null);
  const isSaved = setPending("t1", save);
  await show("a0");
  expect(save).not.toHaveBeenCalled();
  expect(earlier()).toContain("It changes what runs now. Settings and automations stay. Your draft is not changed.");
  expect(earlier()).not.toMatch(/Drop changes|newer changes/);
  expect(draft()).toContain("Opening the review…");
  await show(null);
  expect(save).toHaveBeenCalledOnce();
  expect(draft()).toContain("route New Drop changes");
  expect(earlier()).toContain("Opening the review…");
  expect(server.reviewed).toEqual(["publication", "a0", "publication"]);
});

test("opens what the screen in view is of, though another was still being opened", async () => {
  const held = Promise.withResolvers<undefined>();
  const server = reviewServer({ openings: [() => held.promise] });
  const { earlier, show, showReview } = await page();
  const first = showReview(null);
  await vi.advanceTimersByTimeAsync(0);
  const second = show("a0");
  held.resolve(undefined);
  await vi.runAllTimersAsync();
  await Promise.all([first, second]);
  expect(server.reviewed).toEqual(["publication", "a0"]);
  expect(earlier()).toContain("Check passed: no errors in route");
});

test("brings the page back to why it did not go back, for somebody who went to the draft meanwhile", async () => {
  const answer = Promise.withResolvers<Response>();
  const server = reviewServer({ publish: () => answer.promise });
  const { at, earlier, goBack, show, showReview } = await page();
  await show("a0");
  const work = Promise.all([goBack(), goBack()]);
  await vi.advanceTimersByTimeAsync(0);
  at.hash = "#draft";
  const draft = showReview(null);
  answer.resolve(refusal(409, "live"));
  await vi.runAllTimersAsync();
  await Promise.all([work, draft]);
  expect(at.hash).toBe(address);
  expect(earlier()).toContain("Going back was refused Something else was published");
  expect(server.reviewed).toEqual(["a0"]);
  expect(server.asked.filter(path => path === "/v2/activations")).toHaveLength(1);
});

test("tells that it went back once that is known, after its answer was lost", async () => {
  const server = reviewServer({ publish: lost });
  const { command, earlier, goBack, look, said, show } = await page();
  await show("a0");
  const work = goBack();
  await vi.runAllTimersAsync();
  command.giveUp();
  await vi.runAllTimersAsync();
  await work;
  expect(said).toEqual([]);
  expect(earlier()).not.toMatch(/Went back|refused/);
  server.published = true;
  const looked = look();
  await vi.runAllTimersAsync();
  await looked;
  expect(said).toEqual(["Went back to version 1 as version 2: 1 task. It is the live version now."]);
  expect(earlier()).toContain("goes live with the next publication, unless you drop those changes. See the draft");
});

test("leaves the draft's review to somebody who opened it before the page knew by what it went back", async () => {
  const looks: (() => Response | Promise<Response>)[] = [];
  const server = reviewServer({ looks, publish: lost });
  const { command, draft, goBack, look, said, show } = await page();
  await show("a0");
  const work = goBack();
  await vi.runAllTimersAsync();
  command.giveUp();
  await vi.runAllTimersAsync();
  await work;
  server.published = true;
  const answer = Promise.withResolvers<Response>();
  const used = () => Response.json({ state: "activated", activationId: "a2" });
  looks.push(used, () => answer.promise);
  const looked = look();
  await vi.advanceTimersByTimeAsync(0);
  await show(null);
  answer.resolve(used());
  await vi.runAllTimersAsync();
  await looked;
  expect(draft()).toContain("Check passed: no errors in route");
  expect(said).toHaveLength(1);
});

const changing = (tasks: ReturnType<typeof viewOf>["changes"]["tasks"]) => {
  const view = viewOf();
  return { ...view, changes: { ...view.changes, tasks } };
};

test("offers nothing where the code is the same, and no version of a task that goes", async () => {
  reviewServer({ view: changing([]) });
  const same = await page();
  await same.show("a0");
  expect(same.earlier()).toContain("This is live already Nothing would change.");
  expect(same.earlier()).not.toContain("Check passed");

  reviewServer({ view: changing([{ taskId: "t1", before: "1", after: null, fields: [] }]) });
  const removed = await page();
  await removed.show("a0");
  expect(removed.earlier()).toContain("It changes what runs now.");
  expect(removed.earlier()).not.toContain("To change only");
});

test("has a screen of its own for each address, since a review is opened as its screen comes", async () => {
  reviewServer();
  vi.stubGlobal("localStorage", { getItem: () => null });
  const { shownScreens } = await import("../../../src/shell/screens.js");
  const screenOf = (activationId: string) => JSON.stringify(shownScreens({ view: "go-back", activationId }));
  expect(screenOf("a0")).toContain('"key":"a0"');
  expect(screenOf("a1")).toContain('"key":"a1"');
});
