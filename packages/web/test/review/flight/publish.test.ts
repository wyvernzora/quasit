import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { settle } from "../../support/fake-drafts.js";
import { fakePublisher, type HeldDraft, type Outcome } from "../../support/fake-publisher.js";

const old = "0".repeat(40);
const next = "abcdef0123456789abcdef0123456789abcdef01";
const files = { "tasks/helpdesk/triage/task.ts": "new", "tasks/__proto__/task.ts": "p" };
const held: HeldDraft = { version: 4, base: old, overlay: files };
/** The draft as a publish of version 4 leaves it. */
const clean: HeldDraft = { version: 5, base: next, overlay: {}, published: { commit: next, version: 4 } };

let server: ReturnType<typeof fakePublisher>;
/** The page's address, with what replaced it. */
let address: { hash: string; replace: (hash: string) => void };

/** A page loaded afresh that shows the draft and the commit, and what it has said in toasts. */
async function page() {
  vi.resetModules();
  const drafts = await import("../../../src/draft/store.js");
  const published = await import("../../../src/version/published.js");
  const flight = await import("../../../src/review/flight/store.js");
  const flow = await import("../../../src/review/flight/publish.js");
  await published.readPublished();
  await drafts.loadDraft();
  server.requests.length = 0;
  const say = vi.fn();
  const shown = {
    message: "Update triage",
    files: 2,
    workflows: ["triage-new", "constructor"],
    labelOf: (path: string) => path.replace("tasks/helpdesk/", ""),
    say,
  };
  return {
    ...flow,
    ...drafts,
    publish: () => flow.publish(shown),
    say,
    commit: () => published.publishedState().answer?.commit,
    flight: flight.flightState,
    refusal: () =>
      flight.standing(flight.flightState(), drafts.draftState(), published.publishedState().answer?.commit),
    /** Press a button of the dialog, if it has it. */
    press: (button: "again" | "close") => {
      const { dialog = {} } = flight.flightState();
      if (button in dialog) {
        (dialog as Record<typeof button, () => void>)[button]();
      }
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  server = fakePublisher(held);
  address = {
    hash: "#draft",
    replace: vi.fn((hash: string) => {
      address.hash = hash;
    }),
  };
  vi.stubGlobal("location", address);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Requests since the publish itself, once all that waits has run. */
const readsAfter = async () => {
  await settle();
  return server.requests.slice(1);
};
const draftReads = () => server.requests.filter(request => request === "GET /draft").length;
/** The server published version 4 and deployed it. */
const deploys = () => {
  server.draft = clean;
  server.commit = next;
};
const toast = "Published abcdef0: 2 files. It is the live version now for triage-new, constructor.";

test("a publish holds the page from the click and sends the version and message shown, having read nothing", async () => {
  const { publish, flight, say, commit, draftState } = await page();
  const done = publish();
  expect(flight()).toEqual({ dialog: { kind: "publishing" } });
  expect(server.requests).toEqual(["POST /draft/publish"]);
  expect(server.publishes[0]?.body).toEqual({ version: 4, message: "Update triage" });
  deploys();
  server.publishes[0]?.settle({ status: 200, body: { commit: next, previous: old } });
  await done;
  expect(flight()).toEqual({ focus: "title" });
  expect(commit()).toBe(next);
  expect(draftState().files.size).toBe(0);
  expect(say.mock.calls).toEqual([[toast, "draft"]]);
});

test("a publish that another commit has replaced by the time the page reads is not said to be live", async () => {
  const { publish, say, commit } = await page();
  const done = publish();
  deploys();
  server.commit = "2".repeat(40);
  server.publishes[0]?.settle({ status: 200, body: { commit: next, previous: old } });
  await done;
  expect(commit()).toBe("2".repeat(40));
  expect(say.mock.calls).toEqual([["Published abcdef0: 2 files. Another commit was deployed since.", "draft"]]);
});

const refused = "The server refused to publish: ";
const check = (errors: number, notes = 0) => ({
  ok: false,
  diagnostics: [
    ...Array.from({ length: errors }, () => ({ file: "a", code: "type", message: "Bad." })),
    ...Array.from({ length: notes }, () => ({ file: "a", code: "untyped", message: "Loose." })),
  ],
});
const refusals: [string, number, object, string][] = [
  [
    "stale",
    409,
    { code: "stale", paths: ["tasks/__proto__/task.ts", "tasks/helpdesk/triage/task.ts"] },
    refused +
      "tasks/__proto__/task.ts, triage/task.ts changed in Published after this draft was started, so publishing " +
      "would replace Published’s text with the draft’s. Rebase to accept that, or edit the files first.",
  ],
  [
    "one error",
    422,
    { code: "rejected", check: check(1, 1) },
    refused + "the check found 1 error. Fix it and publish again.",
  ],
  [
    "errors",
    422,
    { code: "rejected", check: check(3) },
    refused + "the check found 3 errors. Fix them and publish again.",
  ],
  [
    "notes alone",
    422,
    { code: "rejected", check: check(0, 2) },
    refused + "the check did not pass. Fix what it found and publish again.",
  ],
  ["the gate", 422, { code: "rejected", message: "Workflow w: Unknown task" }, refused + "Workflow w: Unknown task"],
  [
    "the message",
    400,
    { code: "invalid", message: "Expected text at /message" },
    refused + "Expected text at /message",
  ],
  [
    "conflict",
    409,
    { code: "conflict" },
    "The draft or Published changed since it was shown here, and the draft was read again. Publish again if it is still what you want.",
  ],
  ["busy", 409, { code: "workspace_busy" }, "The server is publishing or pulling right now. Try again in a moment."],
  [
    "behind",
    409,
    { code: "behind" },
    refused + "its branch has commits it has not deployed yet. Pull them, then publish again.",
  ],
  ["too large", 413, { code: "limit" }, "The server refused this: limit"],
  ["a code like an object's key", 409, { code: "constructor" }, "The server refused this: constructor"],
];

test.for(refusals)("refused for %s: the box says why", async ([, status, body, text]) => {
  const { publish, flight, refusal, say, commit } = await page();
  const done = publish();
  server.publishes[0]?.settle({ status, body });
  await done;
  expect(draftReads()).toBe(1);
  expect(refusal()?.text).toBe(text);
  expect(flight().dialog).toBeUndefined();
  expect(flight().focus).toBe("refusal");
  expect(commit()).toBe(old);
  expect(say).not.toHaveBeenCalled();
});

test.for(["conflict", "workspace_busy"])(
  "a publish refused as %s whose version the server records as published is shown as published",
  async code => {
    const { publish, refusal, say, commit, flight } = await page();
    const done = publish();
    deploys();
    server.publishes[0]?.settle({ status: 409, body: { code } });
    await done;
    expect(draftReads()).toBe(1);
    expect(refusal()).toBeUndefined();
    expect(flight().focus).toBe("title");
    expect(commit()).toBe(next);
    expect(say.mock.calls).toEqual([[toast, "draft"]]);
  },
);

test("a check that refused is kept for the Check panel, and no other refusal has one", async () => {
  const { publish, refusal } = await page();
  const first = publish();
  server.publishes[0]?.settle({ status: 422, body: { code: "rejected", check: check(1) } });
  await first;
  expect(refusal()?.check).toEqual(check(1));
  const second = publish();
  expect(refusal()).toBeUndefined();
  server.publishes[1]?.settle({ status: 409, body: { code: "behind" } });
  await second;
  expect(refusal()?.check).toBeUndefined();
  expect(refusal()?.rebase).toBeUndefined();
});

test("a stale publish follows the deployed commit before it says so", async () => {
  const { publish, flight, refusal, commit } = await page();
  server.commit = next;
  server.holdCommit = true;
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "stale", paths: ["a"] } });
  await settle();
  expect(server.requests).toEqual(["POST /draft/publish", "GET /commit"]);
  expect(flight()).toEqual({ dialog: { kind: "publishing" } });
  server.holdCommit = false;
  server.commits[0]?.settle({ status: 200, body: { commit: next } });
  await done;
  expect(commit()).toBe(next);
  expect(refusal()?.text).toContain("a changed in Published");
  expect(refusal()?.rebase).toBe(true);
});

test.for([403, 404])("refused with %i by a server that keeps no draft any more, nothing is said", async status => {
  const { publish, flight, draftState } = await page();
  server.draftReads = [{ status: 404, body: { code: "not_found" } }];
  const done = publish();
  server.publishes[0]?.settle({ status, body: { code: status === 403 ? "publish_off" : "not_found" } });
  await done;
  expect(flight()).toEqual({});
  expect(draftState().status).toBe("off");
});

const lost: Outcome[] = ["no answer", { status: 503, body: { code: "unavailable" } }];

test.for(lost)("not answered (%o), the server's record of this version says it was published", async outcome => {
  const { publish, flight, say, commit } = await page();
  void publish();
  deploys();
  server.publishes[0]?.settle(outcome);
  await settle();
  expect(flight()).toEqual({ focus: "title" });
  expect(commit()).toBe(next);
  expect(say.mock.calls).toEqual([[toast, "draft"]]);
});

test.for(lost)("not answered (%o), a draft still at this version is not published so far", async outcome => {
  for (const published of [undefined, { commit: next, version: 3 }]) {
    const { publish, flight, say, press } = await page();
    server.publishes.length = 0;
    const done = publish();
    server.draft = { ...held, ...(published && { published }) };
    server.publishes[0]?.settle(outcome);
    await settle();
    expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: false });
    press("close");
    await done;
    expect(flight()).toEqual({ focus: "title" });
    expect(say).not.toHaveBeenCalled();
  }
});

const elsewhere: HeldDraft[] = [
  { ...held, version: 9 },
  { ...held, version: 9, published: { commit: next, version: 7 } },
  { version: 9, base: next, overlay: {}, published: { commit: next, version: 8 } },
];

test.for(lost)("not answered (%o), a draft that has moved on cannot tell, and is not judged again", async outcome => {
  for (const draft of elsewhere) {
    server.draft = held;
    const { publish, flight, say, press } = await page();
    server.publishes.length = 0;
    const done = publish();
    server.draft = draft;
    server.publishes[0]?.settle(outcome);
    await settle();
    expect(flight().dialog?.kind).toBe("moved");
    expect(flight().dialog).not.toHaveProperty("again");
    press("close");
    await done;
    expect(flight()).toEqual({ focus: "title" });
    expect(say).not.toHaveBeenCalled();
  }
});

test.for(lost)(
  "not answered (%o) by a server that keeps no draft any more, one toast says it is not known",
  async lost => {
    const { publish, flight, say } = await page();
    server.draftReads = [{ status: 404, body: { code: "not_found" } }];
    void publish();
    address.hash = "#runs";
    server.publishes[0]?.settle(lost);
    await settle();
    expect(flight()).toEqual({});
    expect(address.replace).not.toHaveBeenCalled();
    expect(say.mock.calls).toEqual([
      [
        "The server did not confirm the publish and keeps no draft any more, so it is not known whether it was published.",
        "draft",
      ],
    ]);
  },
);

test.for(lost)("not answered (%o), a failed read leaves it unknown until one succeeds", async outcome => {
  const { publish, flight, press, say } = await page();
  server.draftReads = ["no answer"];
  void publish();
  server.publishes[0]?.settle(outcome);
  await settle();
  expect(flight().dialog).toMatchObject({
    kind: "unread",
    known: "The server did not confirm the publish, so it is not known whether the draft was published.",
    what: "The draft",
    error: "Failed to fetch",
    reading: false,
  });
  expect(flight().dialog).not.toHaveProperty("close");
  deploys();
  press("again");
  await settle();
  expect(say.mock.calls).toEqual([[toast, "draft"]]);
  expect(flight()).toEqual({ focus: "title" });
});

test("the dialog's buttons do nothing while a read one of them began is in flight, and Close ends it after", async () => {
  const { publish, flight, press } = await page();
  const done = publish();
  server.publishes[0]?.settle("no answer");
  await settle();
  const before = draftReads();
  server.holdCommit = true;
  press("again");
  press("again");
  press("close");
  await settle();
  expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: true });
  expect(draftReads()).toBe(before + 1);
  server.commits[0]?.settle({ status: 200, body: { commit: old } });
  await settle();
  expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: false });
  expect(draftReads()).toBe(before + 1);
  press("close");
  await done;
  expect(flight()).toEqual({ focus: "title" });
});

const unread = { kind: "unread", known: "The server refused to publish.", error: "Failed to fetch", reading: false };

test("a stale publish is not shown refused until the deployed commit is read, however often that fails", async () => {
  const { publish, flight, refusal, commit, press } = await page();
  server.commit = next;
  server.holdCommit = true;
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "stale", paths: ["a"] } });
  await settle();
  server.commits[0]?.settle("no answer");
  await settle();
  expect(flight()).toMatchObject({ dialog: { ...unread, what: "The deployed commit" } });
  expect([refusal(), commit(), draftReads()]).toEqual([undefined, old, 0]);
  press("again");
  press("again");
  await settle();
  expect(server.commits).toHaveLength(2);
  expect(flight().dialog).toMatchObject({ kind: "unread", reading: true });
  server.commits[1]?.settle("no answer");
  await settle();
  expect(flight().dialog).toMatchObject({ kind: "unread", reading: false });
  server.holdCommit = false;
  press("again");
  await done;
  expect(commit()).toBe(next);
  expect(refusal()?.text).toContain("a changed in Published");
});

test("a refusal that says the draft was read again is shown only once it was", async () => {
  const { publish, flight, refusal, press } = await page();
  server.draftReads = ["no answer", { status: 503, body: { code: "unavailable" } }];
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "conflict" } });
  await settle();
  expect(flight()).toMatchObject({ dialog: { ...unread, what: "The draft" } });
  press("again");
  await settle();
  expect(flight()).toMatchObject({ dialog: { ...unread, what: "The draft", error: "unavailable" } });
  expect(refusal()).toBeUndefined();
  press("again");
  await done;
  expect(refusal()?.text).toContain("the draft was read again.");
});

test("a publish is said to have been made only once the draft and the deployed commit were read", async () => {
  const { publish, flight, say, press, commit } = await page();
  deploys();
  server.draftReads = ["no answer"];
  server.holdCommit = true;
  const dropped = async (index: number) => {
    await settle();
    server.commits[index]?.settle("no answer");
    await settle();
  };
  const done = publish();
  server.publishes[0]?.settle({ status: 200, body: { commit: next, previous: old } });
  await dropped(0);
  const known = "The draft was published as abcdef0.";
  expect(flight().dialog).toMatchObject({ ...unread, known, what: "The draft" });
  press("again");
  await dropped(1);
  await dropped(2);
  expect(flight().dialog).toMatchObject({ ...unread, known, what: "The deployed commit" });
  expect(say).not.toHaveBeenCalled();
  server.holdCommit = false;
  press("again");
  await done;
  expect(commit()).toBe(next);
  expect(say.mock.calls).toEqual([[toast, "draft"]]);
});

test("a read of the draft that another screen asks for neither closes the dialog nor is sent", async () => {
  const { publish, flight, loadDraft } = await page();
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "stale", paths: ["a"] } });
  server.holdCommit = true;
  await settle();
  void loadDraft();
  expect(await readsAfter()).toEqual(["GET /commit"]);
  expect(flight()).toEqual({ dialog: { kind: "publishing" } });
  server.holdCommit = false;
  server.commits[0]?.settle({ status: 200, body: { commit: old } });
  await done;
  expect(await readsAfter()).toEqual(["GET /commit", "GET /draft", "GET /commit"]);
  await loadDraft();
  expect(draftReads()).toBe(2);
});

test.for(["before", "after"])(
  "a read of the draft begun before the publish and answered %s the flight's own changes nothing of its outcome",
  async order => {
    const { publish, flight, refusal, loadDraft, draftState } = await page();
    server.holdDraft = true;
    void loadDraft();
    const done = publish();
    server.publishes[0]?.settle({ status: 409, body: { code: "conflict" } });
    await settle();
    expect(server.drafts).toHaveLength(2);
    const older = () => {
      server.drafts[0]?.settle({ status: 200, body: held });
      return settle();
    };
    if (order === "before") {
      await older();
      expect(flight()).toEqual({ dialog: { kind: "publishing" } });
    }
    server.drafts[1]?.settle({ status: 200, body: { ...held, version: 6 } });
    await done;
    if (order === "after") {
      await older();
    }
    expect(draftState().version).toBe(6);
    expect(refusal()?.text).toContain("the draft was read again.");
  },
);

test("a refusal of a version the draft has left says only that something changed", async () => {
  for (const body of [
    { code: "rejected", check: check(2) },
    { code: "stale", paths: ["a"] },
  ]) {
    server.draft = held;
    const { publish, refusal } = await page();
    server.publishes.length = 0;
    const done = publish();
    server.draft = { ...held, version: 9 };
    server.publishes[0]?.settle({ status: 409, body });
    await done;
    expect(refusal()).toEqual({
      version: 9,
      commit: old,
      title: "Publish refused",
      text: "The draft or Published changed since it was shown here, and the draft was read again. Publish again if it is still what you want.",
    });
  }
});

test("a refusal over another commit than the one published from says only that something changed", async () => {
  const { publish, refusal } = await page();
  const done = publish();
  server.commit = next;
  server.publishes[0]?.settle({ status: 422, body: { code: "rejected", check: check(2) } });
  await done;
  expect(refusal()).toEqual({
    version: 4,
    commit: next,
    title: "Publish refused",
    text: refusals.find(([name]) => name === "conflict")?.[3],
  });
});

test("a stale refusal is about the commit read for it, so another pulled before the page lets go replaces it", async () => {
  const { publish, refusal } = await page();
  server.commit = next;
  server.holdDraft = true;
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "stale", paths: ["a"] } });
  await settle();
  server.commit = "2".repeat(40);
  server.drafts[0]?.settle({ status: 200, body: held });
  await done;
  expect(refusal()?.text).toBe(refusals.find(([name]) => name === "conflict")?.[3]);
  expect(refusal()?.rebase).toBeUndefined();
});

test("a refusal is not shown over a change that is unsent or failed, and goes with the write that stores it", async () => {
  const { publish, refusal, revertAll, retry, draftState } = await page();
  const done = publish();
  server.publishes[0]?.settle({ status: 422, body: { code: "rejected", check: check(1) } });
  await done;
  expect(refusal()?.check).toEqual(check(1));
  revertAll(() => undefined);
  expect(refusal()).toBeUndefined();
  await settle();
  server.writes[0]?.settle({ status: 503, body: { code: "unavailable" } });
  await settle();
  expect(draftState()).toMatchObject({ version: 4, failure: expect.any(String) as string });
  expect(refusal()).toBeUndefined();
  retry();
  await settle();
  server.writes[1]?.settle({ status: 200, body: { version: 5, base: old } });
  await settle();
  expect(draftState()).toMatchObject({ version: 5, saving: false });
  expect(refusal()).toBeUndefined();
});

test("a refusal goes once the page shows another commit, as after the pull it asks for", async () => {
  const { publish, refusal, loadDraft } = await page();
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "behind" } });
  await done;
  await loadDraft();
  expect(refusal()?.text).toContain("its branch has commits");
  server.commit = next;
  await loadDraft();
  expect(refusal()).toBeUndefined();
});

const outcomes: [string, Outcome, "refusal" | "title"][] = [
  ["refused", { status: 409, body: { code: "behind" } }, "refusal"],
  ["published", { status: 200, body: { commit: old, previous: old } }, "title"],
];

test.for(outcomes)("%s after the address moved, the page goes back to the review first", async ([, outcome, focus]) => {
  const { publish, flight } = await page();
  const dialogs: unknown[] = [];
  address.replace = hash => {
    dialogs.push([hash, flight().dialog?.kind]);
    address.hash = hash;
  };
  const done = publish();
  address.hash = "#runs";
  server.publishes[0]?.settle(outcome);
  await done;
  expect(dialogs).toEqual([["#draft", "publishing"]]);
  expect(flight().focus).toBe(focus);
});

test("an outcome at the review's address leaves the address alone", async () => {
  const { publish } = await page();
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "behind" } });
  await done;
  expect(address.replace).not.toHaveBeenCalled();
});

test("a refusal stands through a failed read of the draft and goes with its next version", async () => {
  const { publish, refusal, loadDraft, draftState } = await page();
  const done = publish();
  server.publishes[0]?.settle({ status: 409, body: { code: "behind" } });
  await done;
  server.draftReads = ["no answer"];
  await loadDraft();
  expect(draftState().error).toBe("Failed to fetch");
  expect(refusal()?.text).toContain("its branch has commits");
  server.draft = { ...held, version: 5 };
  await loadDraft();
  expect(refusal()).toBeUndefined();
});

test("nothing is published while a change is unsent or failed, nor beside a publish in flight", async () => {
  const { publish, typed, draftState } = await page();
  typed("a.ts", "x", undefined);
  void publish();
  expect(server.publishes).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1000);
  server.writes[0]?.settle({ status: 503, body: { code: "unavailable" } });
  await settle();
  expect(draftState().failure).toBeDefined();
  void publish();
  expect(server.publishes).toHaveLength(0);
  const other = await page();
  void other.publish();
  void other.publish();
  expect(server.publishes).toHaveLength(1);
});
