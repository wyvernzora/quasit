import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { settle } from "../../support/fake-drafts.js";
import { fakePublisher, type HeldDraft, type Outcome } from "../../support/fake-publisher.js";

const old = "0".repeat(40);
const deployed = "1".repeat(40);
const next = "2".repeat(40);
const overlay = { "tasks/triage/task.ts": "new", ["__proto__"]: "p", "tasks/triage/gone.ts": null };
/** A draft made on an older commit than the deployed one. */
const held: HeldDraft = { version: 4, base: old, overlay };

let server: ReturnType<typeof fakePublisher>;

/** A page loaded afresh that shows the deployed commit and the draft behind it. */
async function page() {
  vi.resetModules();
  const drafts = await import("../../../src/draft/store.js");
  const published = await import("../../../src/version/published.js");
  const flight = await import("../../../src/review/flight/store.js");
  const { rebase } = await import("../../../src/review/flight/rebase.js");
  await published.readPublished();
  await drafts.loadDraft();
  server.requests.length = 0;
  const say = vi.fn();
  return {
    ...drafts,
    rebase: (hasCases = false) => rebase(say, hasCases),
    say,
    commit: () => published.publishedState().answer?.commit,
    flight: flight.flightState,
    enter: flight.enter,
    dropFocus: flight.dropFocus,
    /** Press Try again, if the dialog has it. */
    again: () => {
      const { dialog } = flight.flightState();
      if (dialog && "again" in dialog) {
        dialog.again();
      }
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  server = fakePublisher(held);
  server.commit = deployed;
  vi.stubGlobal("location", { hash: "#draft" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a rebase writes the version and files of the click on the commit the page shows, holding the page", async () => {
  const { rebase, enter, flight, say, draftState } = await page();
  enter({ refusal: { version: 4, commit: deployed, title: "Publish refused", text: "Stale.", rebase: true } });
  const done = rebase();
  expect(flight()).toEqual({ dialog: { kind: "rebasing" } });
  expect(server.requests).toEqual(["PUT /draft"]);
  expect(server.writes[0]?.body).toEqual({ version: 4, base: deployed, overlay });
  server.draft = { version: 9, base: deployed, overlay };
  server.writes[0]?.settle({ status: 200, body: { version: 9, base: deployed } });
  await done;
  expect(draftState().version).toBe(9);
  expect(flight()).toEqual({ focus: "publish" });
  expect(say.mock.calls).toEqual([["Rebased on the latest commit.", "draft"]]);
});

test("the toast asks to run the changed tasks' cases again when they have any", async () => {
  const { rebase, say } = await page();
  const done = rebase(true);
  server.writes[0]?.settle({ status: 200, body: { version: 5, base: deployed } });
  await done;
  const text = "Rebased on the latest commit. Run the cases again before you publish.";
  expect(say.mock.calls).toEqual([[text, "draft"]]);
});

const unconfirmed = "The server did not confirm the rebase. The draft was read again.";
/** The heading over `text`. */
const titleOf = (text: string | undefined) => (text === unconfirmed ? "Rebase not confirmed" : "Rebase refused");
const failures: [string, Outcome, string, true | undefined][] = [
  [
    "conflict",
    { status: 409, body: { code: "conflict" } },
    "The draft or Published changed since it was shown here, and the draft was read again. Rebase again if it is still what you want.",
    true,
  ],
  [
    "stale",
    { status: 409, body: { code: "stale" } },
    "Published changed again. Rebase again if it is still what you want.",
    true,
  ],
  [
    "busy",
    { status: 409, body: { code: "workspace_busy" } },
    "The server is publishing or pulling right now. Try again in a moment.",
    true,
  ],
  [
    "invalid",
    { status: 400, body: { code: "invalid", message: "Expected text at /a" } },
    "The server refused this: invalid: Expected text at /a",
    undefined,
  ],
  [
    "a code like an object's key",
    { status: 409, body: { code: "constructor" } },
    "The server refused this: constructor",
    undefined,
  ],
  ["no answer", "no answer", unconfirmed, undefined],
  ["unavailable", { status: 503, body: { code: "unavailable" } }, unconfirmed, undefined],
];

test.for(failures)(
  "not rebased for %s: the draft is read again and the box says why",
  async ([, outcome, text, again]) => {
    const { rebase, flight, say } = await page();
    const done = rebase();
    server.writes[0]?.settle(outcome);
    await done;
    expect(server.requests).toContain("GET /draft");
    const refusal = { version: 4, commit: deployed, title: titleOf(text), text, ...(again && { rebase: again }) };
    expect(flight()).toEqual({ refusal, focus: "refusal" });
    expect(say).not.toHaveBeenCalled();
  },
);

test("Published having moved again is followed before the box says so", async () => {
  const { rebase, flight, commit } = await page();
  server.commit = next;
  // The draft now records the commit shown, so only the refusal can tell that Published moved.
  server.draft = { ...held, base: deployed };
  const done = rebase();
  server.holdCommit = true;
  server.writes[0]?.settle({ status: 409, body: { code: "stale" } });
  await settle();
  expect(server.requests).toEqual(["PUT /draft", "GET /commit"]);
  expect(flight()).toEqual({ dialog: { kind: "rebasing" } });
  server.holdCommit = false;
  server.commits[0]?.settle({ status: 200, body: { commit: next } });
  await done;
  expect(commit()).toBe(next);
  expect(flight().refusal?.rebase).toBe(true);
});

test("a draft at another version by then is said to have changed, unless the rebase may have done that", async () => {
  for (const [outcome, text, again] of [
    [{ status: 409, body: { code: "workspace_busy" } }, failures[0]?.[2], true],
    ["no answer", unconfirmed, undefined],
  ] as const) {
    server.draft = held;
    server.writes.length = 0;
    const { rebase, flight } = await page();
    const done = rebase();
    server.draft = { ...held, version: 6 };
    server.writes[0]?.settle(outcome);
    await done;
    expect(flight().refusal).toEqual({
      version: 6,
      commit: deployed,
      title: titleOf(text),
      text,
      ...(again && { rebase: again }),
    });
  }
});

test("a rebase refused over another commit than the one it was put on is said to need another look", async () => {
  const { rebase, flight } = await page();
  const done = rebase();
  server.commit = next;
  server.writes[0]?.settle({ status: 400, body: { code: "invalid" } });
  await done;
  expect(flight().refusal).toEqual({
    version: 4,
    commit: next,
    title: "Rebase refused",
    text: failures[0]?.[2],
    rebase: true,
  });
});

const unread: [string, Outcome, string][] = [
  ["done", { status: 200, body: { version: 5, base: deployed } }, "The draft was rebased."],
  ["refused", { status: 409, body: { code: "conflict" } }, "The server refused to rebase."],
  ["not answered", "no answer", "The server did not confirm the rebase."],
];

test.for(unread)("%s, the outcome waits for the draft to be read", async ([, outcome, known]) => {
  const { rebase, flight, say, again } = await page();
  const done = rebase();
  server.draftReads = ["no answer"];
  server.writes[0]?.settle(outcome);
  await settle();
  expect(flight()).toMatchObject({
    dialog: { kind: "unread", known, what: "The draft", error: "Failed to fetch", reading: false },
  });
  expect(say).not.toHaveBeenCalled();
  again();
  await done;
  expect(flight().dialog).toBeUndefined();
});

test("a rebase refused as stale waits for the deployed commit to be read", async () => {
  const { rebase, flight, commit, again } = await page();
  server.commit = next;
  const done = rebase();
  server.holdCommit = true;
  server.writes[0]?.settle({ status: 409, body: { code: "stale" } });
  await settle();
  server.commits[0]?.settle("no answer");
  await settle();
  expect(flight()).toMatchObject({ dialog: { kind: "unread", what: "The deployed commit" } });
  expect(server.requests).not.toContain("GET /draft");
  server.holdCommit = false;
  again();
  await done;
  expect(commit()).toBe(next);
  expect(flight().refusal?.text).toContain("Published changed again.");
});

test("a focus that no target took goes once the review shows all it has, and the refusal stays", async () => {
  const { enter, flight, dropFocus } = await page();
  const refusal = { version: 4, commit: deployed, title: "Rebase refused", text: "Busy." };
  enter({ focus: "publish", refusal });
  dropFocus(flight(), false);
  expect(flight()).toEqual({ focus: "publish", refusal });
  dropFocus(flight(), true);
  expect(flight()).toEqual({ refusal });
  const waiting = { focus: "publish", dialog: { kind: "rebasing" } } as const;
  enter(waiting);
  dropFocus(flight(), true);
  expect(flight()).toEqual(waiting);
});

test("a focus set after the review last rendered is kept for the render that shows its target", async () => {
  const { enter, flight, dropFocus } = await page();
  const rendered = flight();
  const refusal = { version: 4, commit: deployed, title: "Rebase refused", text: "Busy." };
  const settled = { focus: "refusal", refusal } as const;
  enter(settled);
  dropFocus(rendered, true);
  expect(flight()).toEqual(settled);
});

test("nothing is rebased while a change is unsent", async () => {
  const { rebase, typed, flight } = await page();
  typed("a.ts", "x", undefined);
  void rebase();
  expect(server.writes).toHaveLength(0);
  expect(flight()).toEqual({});
});
