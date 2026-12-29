import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { fakeDrafts, settle } from "../support/fake-drafts.js";
import { fakePublisher } from "../support/fake-publisher.js";

/** `GET /commit` requests the server took and has not answered. */
let reads: { answer: (commit: string) => void; fail: () => void }[];

/** A page loaded afresh, whose reads of the commit wait for the test. */
async function page() {
  vi.resetModules();
  return import("../../src/version/published.js");
}

beforeEach(() => {
  vi.useFakeTimers();
  reads = [];
  vi.stubGlobal("fetch", (path: string) => {
    if (path !== "/commit") {
      return Promise.resolve(Response.json({ files: { "tasks/a/task.ts": path } }));
    }
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    reads.push({
      answer: commit => {
        resolve(Response.json({ commit }));
      },
      fail: () => {
        reject(new TypeError("Failed to fetch"));
      },
    });
    return promise;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("an answer that names the commit shown reads nothing, and one that names another reads and shows it", async () => {
  const { followCommit, publishedState, readPublished } = await page();
  void readPublished();
  await settle();
  reads[0]?.answer("c0");
  await settle();
  expect(publishedState()).toEqual({ answer: { commit: "c0" }, round: 0 });
  void followCommit("c0");
  await settle();
  expect(reads).toHaveLength(1);
  void followCommit("c1");
  await settle();
  expect(reads).toHaveLength(2);
  reads[1]?.answer("c1");
  await settle();
  expect(publishedState()).toEqual({ answer: { commit: "c1" }, round: 1 });
});

test("a read that answers the commit shown changes nothing, so no screen is made anew", async () => {
  const { followCommit, publishedState, readPublished } = await page();
  void readPublished();
  await settle();
  reads[0]?.answer("c0");
  await settle();
  const before = publishedState();
  void followCommit("an older one");
  await settle();
  reads[1]?.answer("c0");
  await settle();
  expect(publishedState()).toBe(before);
});

test("another commit empties the files kept of commits, and the same one keeps them", async () => {
  const { readPublished } = await page();
  const { commitFiles } = await import("../../src/task/history/commit-files.js");
  const read = async (index: number, commit: string) => {
    void readPublished();
    await settle();
    reads[index]?.answer(commit);
    await settle();
  };
  await read(0, "c0");
  const kept = commitFiles("c0");
  await read(1, "c0");
  expect(commitFiles("c0")).toBe(kept);
  await read(2, "c1");
  expect(commitFiles("c0")).not.toBe(kept);
});

test("a failed read keeps the commit shown, and the next answer of the draft reads again", async () => {
  const { followCommit, publishedState, readPublished } = await page();
  void readPublished();
  await settle();
  reads[0]?.answer("c0");
  await settle();
  const before = publishedState();
  void followCommit("c1");
  await settle();
  reads[1]?.fail();
  await settle();
  expect(publishedState()).toBe(before);
  void followCommit("c1");
  await settle();
  reads[2]?.answer("c1");
  await settle();
  expect(publishedState().answer).toEqual({ commit: "c1" });
});

test("a first read that failed says why until one succeeds, which reads every screen again", async () => {
  const { publishedState, readPublished } = await page();
  void readPublished();
  await settle();
  reads[0]?.fail();
  await settle();
  expect(publishedState()).toEqual({ error: "Failed to fetch", round: 0 });
  void readPublished();
  await settle();
  reads[1]?.answer("c0");
  await settle();
  expect(publishedState()).toEqual({ answer: { commit: "c0" }, round: 1 });
});

test("answers in a row read one at a time, and whoever asks during a read waits for one begun after", async () => {
  const { followCommit, publishedState, readPublished } = await page();
  void readPublished();
  await settle();
  void followCommit("c1");
  void followCommit("c1");
  let asked = false;
  void readPublished().then(() => {
    asked = true;
  });
  await settle();
  expect(reads).toHaveLength(1);
  reads[0]?.answer("c0");
  await settle();
  expect(reads).toHaveLength(2);
  expect(asked).toBe(false);
  reads[1]?.answer("c1");
  await settle();
  expect(asked).toBe(true);
  expect(publishedState().answer).toEqual({ commit: "c1" });
  expect(reads).toHaveLength(2);
});

test("a read, a write and a revert of the draft on another commit than the one shown each show that commit", async () => {
  const server = fakeDrafts();
  server.auto = true;
  const { publishedState, readPublished } = await page();
  const { loadDraft, revertAll, typed } = await import("../../src/draft/store.js");
  await readPublished();
  const shown = () => publishedState().answer?.commit;
  expect(shown()).toBe("c0");
  server.commit = "c1";
  await loadDraft();
  expect(shown()).toBe("c1");
  server.commit = "c2";
  typed("a/task.ts", "a1", "a0");
  await vi.advanceTimersByTimeAsync(1000);
  expect(shown()).toBe("c2");
  server.commit = "c3";
  server.holdReads = true;
  revertAll(() => undefined);
  await settle();
  server.reads[0]?.answer();
  await settle();
  expect(shown()).toBe("c3");
});

test("a pull under a draft with changes, which keeps its base, is followed at the next read of the draft", async () => {
  const server = fakePublisher({ version: 4, base: "c0", overlay: { "a/task.ts": "a1" } });
  const { publishedState, readPublished } = await page();
  const { loadDraft } = await import("../../src/draft/store.js");
  await readPublished();
  await loadDraft();
  server.commit = "c1";
  await loadDraft();
  expect(publishedState()).toEqual({ answer: { commit: "c1" }, round: 1 });
});

test("each read of the draft is followed by one read of the commit, and a write only when it names another", async () => {
  const server = fakePublisher({ version: 4, base: "c0", overlay: { "a/task.ts": "a1" } });
  const { publishedState, readPublished } = await page();
  const { loadDraft, typed } = await import("../../src/draft/store.js");
  await readPublished();
  const before = publishedState();
  server.requests.length = 0;
  await loadDraft();
  await loadDraft();
  expect(server.requests).toEqual(["GET /draft", "GET /commit", "GET /draft", "GET /commit"]);
  expect(publishedState()).toBe(before);
  server.requests.length = 0;
  typed("a/task.ts", "a2", "a0");
  await vi.advanceTimersByTimeAsync(1000);
  server.writes[0]?.settle({ status: 200, body: { version: 5, base: "c0" } });
  await settle();
  expect(server.requests).toEqual(["PUT /draft"]);
  typed("a/task.ts", "a3", "a0");
  await vi.advanceTimersByTimeAsync(1000);
  server.writes[1]?.settle({ status: 200, body: { version: 6, base: "c1" } });
  await settle();
  expect(server.requests).toEqual(["PUT /draft", "PUT /draft", "GET /commit"]);
});

test("reads of the draft at once read the commit one at a time", async () => {
  const server = fakePublisher({ version: 4, base: "c0", overlay: { "a/task.ts": "a1" } });
  const { publishedState } = await page();
  const { loadDraft } = await import("../../src/draft/store.js");
  server.holdCommit = true;
  void loadDraft();
  await settle();
  void loadDraft();
  void loadDraft();
  await settle();
  expect(server.commits).toHaveLength(1);
  server.commits[0]?.settle({ status: 200, body: { commit: "c0" } });
  await settle();
  expect(server.commits).toHaveLength(2);
  server.commits[1]?.settle({ status: 200, body: { commit: "c1" } });
  await settle();
  expect(server.commits).toHaveLength(2);
  expect(publishedState().answer).toEqual({ commit: "c1" });
});

test("the reads of the draft that a revert and a refused write make are each followed by one of the commit", async () => {
  const held = { version: 4, base: "c0", overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } };
  const server = fakePublisher(held);
  const { publishedState, readPublished } = await page();
  const { loadDraft, revertTask, typed } = await import("../../src/draft/store.js");
  await readPublished();
  await loadDraft();
  server.requests.length = 0;
  server.commit = "c1";
  revertTask("a", ["a"], () => undefined);
  await settle();
  expect(server.requests.toSorted()).toEqual(["GET /commit", "GET /draft", "PUT /draft"]);
  expect(publishedState().answer).toEqual({ commit: "c1" });
  server.writes[0]?.settle({ status: 200, body: { version: 5, base: "c1" } });
  await settle();
  server.requests.length = 0;
  server.commit = "c2";
  typed("b/task.ts", "b2", "b0");
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.requests).toEqual(["PUT /draft"]);
  server.draftReads = ["no answer"];
  server.writes[1]?.settle({ status: 409, body: { code: "conflict" } });
  await settle();
  expect(server.requests).toEqual(["PUT /draft", "GET /draft", "GET /commit"]);
  expect(publishedState().answer).toEqual({ commit: "c2" });
});
