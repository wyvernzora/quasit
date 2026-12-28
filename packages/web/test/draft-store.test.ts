import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { fakeDrafts, settle } from "./fake-drafts.js";

let server: ReturnType<typeof fakeDrafts>;

/** A page loaded afresh, its modules new as each page load's are, having read the draft as it loads. */
async function page() {
  vi.resetModules();
  const store = await import("../src/draft-store.js");
  const said: string[] = [];
  store.onNotice(text => said.push(text));
  await store.loadDraft();
  const files = () => Object.fromEntries(store.draftState().files);
  return { ...store, said, files, asks: () => store.asksBeforeLeaving(store.draftState()) };
}

const pause = () => vi.advanceTimersByTimeAsync(1000);
const sent = () => server.puts.map(({ body }) => body);

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("two pages typing into different tasks with no draft make one draft that holds both changes", async () => {
  server.auto = true;
  const [one, other] = [await page(), await page()];
  one.typed("a/task.ts", "a1", "a0");
  other.typed("b/task.ts", "b1", "b0");
  await pause();
  expect(sent()).toEqual([
    { version: 0, overlay: { "a/task.ts": "a1" } },
    { version: 0, overlay: { "b/task.ts": "b1" } },
    { version: 1, overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } },
  ]);
  expect(server.held).toEqual({ version: 2, overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } });
  expect([one.asks(), other.asks()]).toEqual([false, false]);
  expect([one.said, other.said]).toEqual([[], []]);
});

test("two pages typing into the same file store one text, and neither counts it unsaved", async () => {
  server.auto = true;
  const [one, other] = [await page(), await page()];
  one.typed("a/task.ts", "mine", "a0");
  other.typed("a/task.ts", "theirs", "a0");
  await pause();
  expect(server.held).toEqual({ version: 2, overlay: { "a/task.ts": "theirs" } });
  expect([one.asks(), other.asks()]).toEqual([false, false]);
});

test("a creation applied without an answer, then more typing, leaves one draft with the latest text", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  server.puts[0]?.drop(true);
  await settle();
  expect(one.draftState().failure).toBe("The server did not answer, so the change may not be saved.");
  server.auto = true;
  one.typed("a/task.ts", "a12", "a0");
  await pause();
  expect(sent().slice(1)).toEqual([
    { version: 0, overlay: { "a/task.ts": "a12" } },
    { version: 1, overlay: { "a/task.ts": "a12" } },
  ]);
  expect(server.held).toEqual({ version: 2, overlay: { "a/task.ts": "a12" } });
  expect(one.asks()).toBe(false);
});

test("a draft removed elsewhere is made again with the unsent change alone, which the toast says once", async () => {
  server.held = { version: 4, overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } };
  server.last = 4;
  const one = await page();
  server.held = undefined;
  server.auto = true;
  one.typed("a/task.ts", "a12", "a0");
  await pause();
  expect(sent()).toEqual([
    { version: 4, overlay: { "a/task.ts": "a12", "b/task.ts": "b1" } },
    { version: 0, overlay: { "a/task.ts": "a12" } },
  ]);
  expect(one.files()).toEqual({ "a/task.ts": "a12" });
  expect(one.said).toEqual([
    "The draft was published or removed elsewhere. Started it again with your unsent changes.",
  ]);
});

test("a draft removed elsewhere and made again by a revert's write says so, unless it is made without files", async () => {
  server.held = { version: 4, overlay: { "a/task.ts": "a1" } };
  server.last = 4;
  const one = await page();
  server.held = undefined;
  server.auto = true;
  one.typed("b/task.ts", "b1", "b0");
  one.revertTask("a", ["a", "b"], () => undefined);
  await settle();
  expect(sent()).toEqual([{ version: 0, overlay: { "b/task.ts": "b1" } }]);
  expect(one.said).toEqual([
    "The draft was published or removed elsewhere. Started it again with your unsent changes.",
  ]);
  server.held = undefined;
  one.revertAll(() => undefined);
  await settle();
  expect([sent()[1], one.said.length]).toEqual([{ version: 0, overlay: {} }, 1]);
});

test("a failure shows, and nothing is sent until a change or Try again, also for text typed during it", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  one.typed("a/task.ts", "a12", "a0");
  await pause();
  server.puts[0]?.refuse(400, "invalid");
  await settle();
  expect(one.draftState()).toMatchObject({ failure: "The server refused this: invalid", saving: true });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(1);
  one.retry();
  expect(sent()[1]).toEqual({ version: 0, overlay: { "a/task.ts": "a12" } });
  one.typed("a/task.ts", "a123", "a0");
  server.puts[1]?.refuse(400, "invalid");
  await settle();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(2);
  one.typed("a/task.ts", "a1234", "a0");
  await pause();
  expect(sent()[2]).toEqual({ version: 0, overlay: { "a/task.ts": "a1234" } });
});

test("a change typed while a write is in flight goes with the next write, never two at once", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  one.typed("a/task.ts", "a12", "a0");
  one.typed("b/task.ts", "b1", "b0");
  await vi.advanceTimersByTimeAsync(5000);
  expect(server.puts).toHaveLength(1);
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  expect(sent()).toEqual([
    { version: 0, overlay: { "a/task.ts": "a1" } },
    { version: 1, overlay: { "a/task.ts": "a12", "b/task.ts": "b1" } },
  ]);
  expect(one.asks()).toBe(false);
});

test("a second conflict in a row is a failure, and sends no third write", async () => {
  server.held = { version: 1, overlay: {} };
  const one = await page();
  server.held = { version: 2, overlay: { "b/task.ts": "b" } };
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  server.held = { version: 3, overlay: { "b/task.ts": "b2" } };
  server.puts[0]?.answer();
  await settle();
  server.held = { version: 5, overlay: {} };
  server.puts[1]?.answer();
  await settle();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([
    { version: 1, overlay: { "a/task.ts": "a1" } },
    { version: 3, overlay: { "a/task.ts": "a1", "b/task.ts": "b2" } },
  ]);
  expect(one.draftState().failure).toBe("The server refused this: conflict");
});

test("a conflict over the text this page typed writes it once more over the draft as read", async () => {
  server.auto = true;
  const [one, other] = [await page(), await page()];
  one.typed("a/task.ts", "same", "a0");
  other.typed("a/task.ts", "same", "a0");
  await pause();
  expect(sent()).toEqual([
    { version: 0, overlay: { "a/task.ts": "same" } },
    { version: 0, overlay: { "a/task.ts": "same" } },
    { version: 1, overlay: { "a/task.ts": "same" } },
  ]);
  expect([one.asks(), other.asks()]).toEqual([false, false]);
});

test("typing and putting the text back with no draft costs one write of no files, then shows no draft", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  one.typed("a/task.ts", "a0", "a0");
  expect(one.asks()).toBe(true);
  await pause();
  expect(sent()).toEqual([{ version: 0, overlay: {} }]);
  server.puts[0]?.answer();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(1);
  expect(one.draftState()).toMatchObject({ saving: false, failure: undefined });
  expect(one.files()).toEqual({});
  expect(one.asks()).toBe(false);
});

test("a text equal to Published's takes its path out of the draft", async () => {
  server.held = { version: 3, overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } };
  server.last = 3;
  server.auto = true;
  const one = await page();
  one.typed("a/task.ts", "a0", "a0");
  await pause();
  expect(server.held).toEqual({ version: 4, overlay: { "b/task.ts": "b1" } });
});

test("closing the page asks first while a pause is pending, a write in flight or a failure standing", async () => {
  const one = await page();
  expect(one.asks()).toBe(false);
  one.typed("a/task.ts", "a1", "a0");
  expect(one.asks()).toBe(true);
  await pause();
  expect(server.puts).toHaveLength(1);
  expect(one.asks()).toBe(true);
  server.puts[0]?.refuse(500, "internal");
  await settle();
  expect(one.asks()).toBe(true);
  server.auto = true;
  one.retry();
  await settle();
  expect(one.asks()).toBe(false);
});

test("reads apply in the order they began, and a failed read keeps what was read and says why", async () => {
  server.held = { version: 1, overlay: { "a/task.ts": "one" } };
  const one = await page();
  server.holdReads = true;
  void one.loadDraft();
  server.held = { version: 2, overlay: { "a/task.ts": "two" } };
  void one.loadDraft();
  server.reads[1]?.answer();
  await settle();
  server.reads[0]?.answer();
  await settle();
  expect(one.files()).toEqual({ "a/task.ts": "two" });
  void one.loadDraft();
  server.reads[2]?.drop();
  await settle();
  expect(one.draftState()).toMatchObject({ status: "read", error: "Failed to fetch" });
  expect(one.files()).toEqual({ "a/task.ts": "two" });
});

test("a read is not made, nor applied, while something typed is not stored", async () => {
  server.held = { version: 1, overlay: { "a/task.ts": "one" } };
  const one = await page();
  server.holdReads = true;
  server.held = { version: 2, overlay: { "a/task.ts": "theirs" } };
  void one.loadDraft();
  one.typed("a/task.ts", "mine", "a0");
  server.reads[0]?.answer();
  await settle();
  void one.loadDraft();
  expect(server.reads).toHaveLength(1);
  expect(one.files()).toEqual({ "a/task.ts": "mine" });
  await pause();
  expect(sent()).toEqual([{ version: 1, overlay: { "a/task.ts": "mine" } }]);
});

test("a server that keeps no drafts is told from one that holds none yet", async () => {
  const none = await page();
  expect(none.draftState()).toMatchObject({ status: "read" });
  server.off = true;
  const off = await page();
  expect(off.draftState().status).toBe("off");
});

test("a draft that exists with no files has no changes", async () => {
  server.held = { version: 7, overlay: {} };
  const one = await page();
  expect(one.draftState()).toMatchObject({ status: "read" });
  expect(one.draftState().files.size).toBe(0);
});

test("a file typed and put back is this page's, its put-back stored over another window's change to it", async () => {
  const [one, other] = [await page(), await page()];
  other.typed("b/task.ts", "theirs", "b0");
  one.typed("a/task.ts", "a1", "a0");
  one.typed("b/task.ts", "b1", "b0");
  one.typed("b/task.ts", "b0", "b0");
  server.auto = true;
  await pause();
  expect(sent()).toEqual([
    { version: 0, overlay: { "b/task.ts": "theirs" } },
    { version: 0, overlay: { "a/task.ts": "a1" } },
    { version: 1, overlay: { "a/task.ts": "a1" } },
  ]);
  expect(server.held?.overlay).toEqual({ "a/task.ts": "a1" });
  expect(one.files()).toEqual(server.held?.overlay);
});

test("a file typed during a write and put back before its answer is written once it answers", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  one.typed("b/task.ts", "b1", "b0");
  one.typed("b/task.ts", "b0", "b0");
  server.puts[0]?.answer();
  await settle();
  expect(sent()[1]).toEqual({ version: 1, overlay: { "a/task.ts": "a1" } });
  expect(one.asks()).toBe(true);
  server.puts[1]?.answer();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(2);
  expect(one.asks()).toBe(false);
});

test("a file put back during a write that changes it is sent back after the answer", async () => {
  server.held = { version: 1, overlay: {} };
  server.last = 1;
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  one.typed("a/task.ts", "a0", "a0");
  expect(one.asks()).toBe(true);
  server.auto = true;
  server.puts[0]?.answer();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toEqual([
    { version: 1, overlay: { "a/task.ts": "a1" } },
    { version: 2, overlay: {} },
  ]);
  expect(one.asks()).toBe(false);
});

test("a read that finds the server keeps no drafts any more leaves no draft, no files and nothing to send", async () => {
  server.held = { version: 3, overlay: { "a/task.ts": "a1" } };
  const one = await page();
  expect(one.files()).toEqual({ "a/task.ts": "a1" });
  server.off = true;
  await one.loadDraft();
  expect(one.draftState()).toMatchObject({ status: "off", saving: false, failure: undefined });
  expect(one.files()).toEqual({});
});

test("a conflict whose reread finds the server keeps no drafts leaves no draft and nothing to send", async () => {
  server.held = { version: 3, overlay: {} };
  const one = await page();
  server.held = { version: 4, overlay: {} };
  server.last = 4;
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  server.off = true;
  server.puts[0]?.answer();
  await settle();
  expect(one.draftState()).toMatchObject({ status: "off", saving: false, failure: undefined });
  expect(one.files()).toEqual({});
});

test("the check and a test send the text typed and not yet stored", async () => {
  const { checkBody } = await import("../src/draft-check.js");
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  expect(checkBody(one.draftState())).toEqual({ overlay: { "a/task.ts": "a1" } });
});

test("a failed write whose text is put back keeps its failure until the next write is stored", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  server.puts[0]?.refuse(413, "limit");
  await settle();
  one.typed("a/task.ts", "a0", "a0");
  expect(one.draftState()).toMatchObject({ failure: "The server refused this: limit", saving: true });
  await pause();
  expect(sent()[1]).toEqual({ version: 0, overlay: {} });
  server.puts[1]?.answer();
  await settle();
  expect(one.draftState()).toMatchObject({ failure: undefined, saving: false });
  expect(one.files()).toEqual({});
});

test("each keystroke starts the pause again", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await vi.advanceTimersByTimeAsync(600);
  one.typed("a/task.ts", "a12", "a0");
  await vi.advanceTimersByTimeAsync(600);
  expect(server.puts).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(400);
  expect(sent()).toEqual([{ version: 0, overlay: { "a/task.ts": "a12" } }]);
});

test("text typed during a write stays this page's, and its latest is written as soon as the write answers", async () => {
  const one = await page();
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  one.typed("a/task.ts", "a12", "a0");
  one.typed("a/task.ts", "a123", "a0");
  await vi.advanceTimersByTimeAsync(5000);
  expect(server.puts).toHaveLength(1);
  server.puts[0]?.answer();
  await settle();
  expect(one.draftState().saving).toBe(true);
  expect(one.files()).toEqual({ "a/task.ts": "a123" });
  expect(sent()).toEqual([
    { version: 0, overlay: { "a/task.ts": "a1" } },
    { version: 1, overlay: { "a/task.ts": "a123" } },
  ]);
  server.puts[1]?.answer();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.puts).toHaveLength(2);
  expect(one.asks()).toBe(false);
});

test("a server refusing every write gets one request for each change or Try again, never more", async () => {
  const one = await page();
  const refused = async () => {
    server.puts.at(-1)?.refuse(500, "internal");
    await vi.advanceTimersByTimeAsync(10_000);
  };
  one.typed("a/task.ts", "a1", "a0");
  await pause();
  await refused();
  expect(server.puts).toHaveLength(1);
  one.typed("a/task.ts", "a12", "a0");
  await pause();
  await refused();
  expect(server.puts).toHaveLength(2);
  one.retry();
  await refused();
  expect(server.puts).toHaveLength(3);
  one.revertAll(() => undefined);
  await settle();
  await refused();
  expect(server.puts).toHaveLength(4);
});

test("a put-back whose write was applied without an answer keeps the failure, and Try again stores it", async () => {
  server.held = { version: 1, overlay: { "a/task.ts": "a1" } };
  server.last = 1;
  const one = await page();
  one.typed("b/task.ts", "b1", "b0");
  await pause();
  one.typed("b/task.ts", "b0", "b0");
  server.puts[0]?.drop(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(one.draftState()).toMatchObject({
    failure: "The server did not answer, so the change may not be saved.",
    saving: true,
  });
  expect(one.files()).toEqual({ "a/task.ts": "a1" });
  expect(one.asks()).toBe(true);
  expect(server.puts).toHaveLength(1);
  server.auto = true;
  one.retry();
  await settle();
  expect(sent().slice(1)).toEqual([
    { version: 1, overlay: { "a/task.ts": "a1" } },
    { version: 2, overlay: { "a/task.ts": "a1" } },
  ]);
  expect(server.held).toEqual({ version: 3, overlay: { "a/task.ts": "a1" } });
  expect(one.draftState()).toMatchObject({ failure: undefined, saving: false });
});

test("a put-back whose write meets another window's text in a conflict is stored over it", async () => {
  server.held = { version: 1, overlay: { "a/task.ts": "a1" } };
  server.last = 1;
  const one = await page();
  one.typed("b/task.ts", "b1", "b0");
  await pause();
  one.typed("b/task.ts", "b0", "b0");
  server.held = { version: 2, overlay: { "a/task.ts": "a1", "b/task.ts": "b2" } };
  server.last = 2;
  server.auto = true;
  server.puts[0]?.answer();
  await settle();
  expect(sent()).toEqual([
    { version: 1, overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } },
    { version: 2, overlay: { "a/task.ts": "a1", "b/task.ts": "b1" } },
    { version: 3, overlay: { "a/task.ts": "a1" } },
  ]);
  expect(server.held).toEqual({ version: 4, overlay: { "a/task.ts": "a1" } });
  expect(one.files()).toEqual({ "a/task.ts": "a1" });
  expect(one.asks()).toBe(false);
});
