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
    refusal: () => flight.standing(flight.flightState(), drafts.draftState().version),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  server = fakePublisher(held);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
      "tasks/__proto__/task.ts, triage/task.ts changed in Published after this draft was started. The differences " +
      "shown here are against that newer version, so publishing would replace it with the draft’s text. Rebase to " +
      "accept that, or edit the files first.",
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
    "The draft changed since it was shown here. It was read again. Publish again if it is still what you want.",
  ],
  [
    "busy",
    409,
    { code: "workspace_busy" },
    "The server is publishing or pulling right now. Nothing was published. Try again in a moment.",
  ],
  [
    "behind",
    409,
    { code: "behind" },
    refused + "its branch has commits it has not deployed yet. Pull them, then publish again.",
  ],
  ["too large", 413, { code: "limit" }, "The server refused this: limit"],
  ["a code like an object's key", 409, { code: "constructor" }, "The server refused this: constructor"],
];

test.for(refusals)("refused for %s: nothing was published, and the box says why", async ([, status, body, text]) => {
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
  const done = publish();
  deploys();
  server.publishes[0]?.settle(outcome);
  await done;
  expect(flight()).toEqual({ focus: "title" });
  expect(commit()).toBe(next);
  expect(say.mock.calls).toEqual([[toast, "draft"]]);
});

test.for(lost)("not answered (%o), a record of another version or none leaves it open", async outcome => {
  for (const published of [undefined, { commit: next, version: 3 }, { commit: next, version: 5 }]) {
    const { publish, flight, say } = await page();
    server.publishes.length = 0;
    const done = publish();
    server.draft = { ...held, ...(published && { published }) };
    server.publishes[0]?.settle(outcome);
    await done;
    expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: false });
    expect(say).not.toHaveBeenCalled();
  }
});

test.for(lost)("not answered (%o), a failed read leaves it unknown until one succeeds", async outcome => {
  const { publish, flight, closeUnconfirmed, say } = await page();
  server.draftReads = ["no answer"];
  const done = publish();
  server.publishes[0]?.settle(outcome);
  await done;
  expect(flight().dialog).toMatchObject({ kind: "unknown", reading: false });
  closeUnconfirmed();
  expect(flight().dialog?.kind).toBe("unknown");
  deploys();
  const { dialog } = flight();
  if (dialog && "again" in dialog) {
    dialog.again();
  }
  await vi.waitFor(() => {
    expect(say.mock.calls).toEqual([[toast, "draft"]]);
  });
  expect(flight()).toEqual({ focus: "title" });
});

test("the dialog's buttons do nothing while a read one of them began is in flight, and Close ends it after", async () => {
  const { publish, flight, closeUnconfirmed } = await page();
  const done = publish();
  server.publishes[0]?.settle("no answer");
  await done;
  const { dialog } = flight();
  const again = dialog && "again" in dialog ? dialog.again : () => undefined;
  const before = draftReads();
  again();
  expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: true });
  again();
  closeUnconfirmed();
  expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: true });
  await vi.waitFor(() => {
    expect(flight().dialog).toMatchObject({ kind: "unconfirmed", reading: false });
  });
  expect(draftReads()).toBe(before + 1);
  closeUnconfirmed();
  expect(flight()).toEqual({ focus: "title" });
});

test("a publish is judged by the version it was sent with, whatever version the page has when the answer comes", async () => {
  const { publish, flight, loadDraft, draftState } = await page();
  const done = publish();
  server.draft = { ...held, version: 9 };
  await loadDraft();
  expect(draftState().version).toBe(9);
  server.draft = { ...held, version: 9, published: { commit: next, version: 9 } };
  server.publishes[0]?.settle("no answer");
  await done;
  expect(flight().dialog).toMatchObject({ kind: "unconfirmed" });
  deploys();
  const { dialog } = flight();
  if (dialog && "again" in dialog) {
    dialog.again();
  }
  await vi.waitFor(() => {
    expect(flight()).toEqual({ focus: "title" });
  });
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
