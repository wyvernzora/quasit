import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ApiError } from "../../src/api/client.js";
import type { CheckAnswer } from "../../src/api/check.js";
import { checker } from "../../src/draft/checker.js";
import { checkBody, overlayBody, testReadiness } from "../../src/draft/check.js";
import { editorMarks } from "../../src/task/code/problems.js";

interface Sent {
  readonly body: object;
  readonly answer: (data: CheckAnswer) => void;
  readonly fail: (error: unknown) => void;
}

let sent: Sent[];
const send = (body: object) => {
  const { promise, resolve, reject } = Promise.withResolvers<CheckAnswer>();
  sent.push({ body, answer: resolve, fail: reject });
  return promise;
};
const answer = (n: number): CheckAnswer => ({ diagnostics: [], ok: n }) as unknown as CheckAnswer;
const settle = () => vi.advanceTimersByTimeAsync(0);
const draft = { status: "read", error: undefined, saving: false, failure: undefined } as const;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
});
afterEach(() => {
  vi.useRealTimers();
});

test("a check sends the draft's files only when it changes any, those it deletes and odd names included", () => {
  expect(overlayBody(new Map())).toEqual({});
  const body = overlayBody(
    new Map([
      ["__proto__", "p"],
      ["constructor", null],
    ]),
  );
  expect(JSON.stringify(body)).toBe('{"overlay":{"__proto__":"p","constructor":null}}');
});

test("a check wants the working state: nothing while the draft is unread, and no overlay for an empty draft", () => {
  expect(checkBody({ status: "unread", files: new Map() })).toBeUndefined();
  expect(checkBody({ status: "off", files: new Map() })).toEqual({});
  expect(checkBody({ status: "read", files: new Map() })).toEqual({});
  expect(checkBody({ status: "read", files: new Map([["t/task.ts", "x"]]) })).toEqual({
    overlay: { "t/task.ts": "x" },
  });
});

test("a check goes at once, then after typing pauses, never two at once and the newest after an answer", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false);
  expect(sent.map(({ body }) => body)).toEqual([{}]);
  check.want({ overlay: { a: "1" } }, true);
  await vi.advanceTimersByTimeAsync(600);
  check.want({ overlay: { a: "12" } }, true);
  await vi.advanceTimersByTimeAsync(600);
  expect(sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(400);
  expect(sent).toHaveLength(1);
  sent[0]?.answer(answer(1));
  await settle();
  expect(sent.map(({ body }) => body)).toEqual([{}, { overlay: { a: "12" } }]);
  expect(check.state({ overlay: { a: "12" } })).toMatchObject({ data: answer(1), current: false });
  sent[1]?.answer(answer(2));
  await settle();
  expect(check.state({ overlay: { a: "12" } })).toMatchObject({ data: answer(2), current: true });
  check.want({ overlay: { a: "12" } }, true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(sent).toHaveLength(2);
});

test("an answer is current only for exactly what the caller wants as it renders, before it asks for that", async () => {
  const check = checker(send, vi.fn());
  check.want({ overlay: { a: "1" } }, false);
  sent[0]?.answer(answer(1));
  await settle();
  expect(check.state({ overlay: { a: "1" } }).current).toBe(true);
  expect(check.state({ overlay: { a: "12" } })).toMatchObject({ data: answer(1), current: false });
  expect(check.state(undefined)).toEqual({ current: false, off: false });
});

test("a failed check shows its failure alone, not current until one of that text answers", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false);
  sent[0]?.answer(answer(1));
  await settle();
  const typed = { overlay: { a: "x" } };
  check.want(typed, false);
  expect(testReadiness(draft, check.state(typed))).toBe("reading");
  sent[1]?.fail(new ApiError(500, "internal", "broke"));
  await settle();
  expect(check.state(typed)).toEqual({ error: "internal: broke", current: false, off: false });
  expect(testReadiness(draft, check.state(typed))).toBe("failed");
  check.reload();
  expect(sent[2]?.body).toEqual(typed);
  sent[2]?.answer(answer(3));
  await settle();
  expect(testReadiness(draft, check.state(typed))).toBe("read");
});

test("a server that takes no draft's files says so in the console's words", async () => {
  const check = checker(send, vi.fn());
  check.want({ overlay: { a: "x" } }, false);
  sent[0]?.fail(new ApiError(403, "overlays_off", "overlays_off"));
  await settle();
  expect(check.state({ overlay: { a: "x" } })).toMatchObject({
    error: "The server was started without --overlays, so Check and Run work only without changes",
    off: true,
  });
});

test("a new commit is checked at once, and the old commit's answer is neither current nor shown meanwhile", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false, "c1");
  sent[0]?.answer(answer(1));
  await settle();
  check.want({}, false, "c2");
  expect(check.state({}, "c2")).toEqual({ current: false, off: false });
  expect(sent).toHaveLength(2);
});

test("a reload during a check sends another once it answers, and the first answer is not current", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false, "c1");
  check.reload();
  expect(sent).toHaveLength(1);
  sent[0]?.answer(answer(1));
  await settle();
  expect(sent).toHaveLength(2);
  expect(check.state({}, "c1")).toMatchObject({ data: answer(1), current: false });
  sent[1]?.answer(answer(2));
  await settle();
  expect(check.state({}, "c1")).toMatchObject({ data: answer(2), current: true });
});

test("an answer for the commit before, arriving after a new one is wanted, is not current", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false, "c1");
  check.want({}, false, "c2");
  sent[0]?.answer(answer(1));
  await settle();
  expect(check.state({}, "c2").current).toBe(false);
  sent[1]?.answer(answer(2));
  await settle();
  expect(check.state({}, "c2")).toMatchObject({ data: answer(2), current: true });
});

test("a re-read of the same text keeps the last answer current while it is in flight", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false);
  sent[0]?.answer(answer(1));
  await settle();
  check.reread();
  expect(sent).toHaveLength(2);
  expect(testReadiness(draft, check.state({}))).toBe("read");
  check.reread();
  sent[1]?.answer(answer(2));
  await settle();
  expect(sent).toHaveLength(3);
  expect(testReadiness(draft, check.state({}))).toBe("read");
});

test("text typed with no check in flight is checked a second after typing pauses", async () => {
  const check = checker(send, vi.fn());
  check.want({}, false);
  sent[0]?.answer(answer(1));
  await settle();
  check.want({ overlay: { a: "x" } }, true);
  await vi.advanceTimersByTimeAsync(999);
  expect(sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent[1]?.body).toEqual({ overlay: { a: "x" } });
});

test("the editor marks lines only from a current answer", () => {
  const found = { own: [{ file: "t/task.ts", line: 3, code: "x", message: "m" }], errors: 1, notes: 0, elsewhere: 0 };
  expect(editorMarks(true, found, "t/task.ts")).toEqual([{ line: 3, column: undefined, message: "m" }]);
  expect(editorMarks(false, found, "t/task.ts")).toEqual([]);
  expect(editorMarks(true, found, "t/task.md")).toEqual([]);
});

test("a test waits for the draft settled for what it sends, then for a check current for the text shown", () => {
  expect(testReadiness({ ...draft, status: "unread" }, { current: true })).toBe("draft reading");
  expect(testReadiness({ ...draft, status: "unread", error: "broke" }, { current: true })).toBe("draft failed");
  const refused = { ...draft, saving: true, failure: "The server refused this: limit" };
  expect(testReadiness(refused, { current: true })).toBe("draft unsaved");
  expect(testReadiness({ ...draft, saving: true }, { current: true })).toBe("draft saving");
  expect(testReadiness(draft, { error: "broke", current: false })).toBe("failed");
  expect(testReadiness(draft, { current: false })).toBe("reading");
  expect(testReadiness(draft, { current: true })).toBe("read");
  expect(testReadiness({ ...draft, status: "off" }, { current: true })).toBe("read");
});

test("a task that is not checked waits for the draft alone", () => {
  expect(testReadiness(draft)).toBe("read");
  expect(testReadiness({ ...draft, status: "unread" })).toBe("draft reading");
  expect(testReadiness({ ...draft, status: "unread", error: "broke" })).toBe("draft failed");
  expect(testReadiness({ ...draft, saving: true, failure: "The server did not answer." })).toBe("draft unsaved");
  expect(testReadiness({ ...draft, saving: true })).toBe("draft saving");
});
