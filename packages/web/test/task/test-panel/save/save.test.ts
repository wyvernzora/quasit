import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { parseCase } from "@quasit/catalog/case";

import { fakeDrafts, settle } from "../../../support/fake-drafts.js";
import { runOf } from "../../../support/test-runs.js";

const cases = "tasks/x/cases/";
const news = "Saved 1 case to the draft. Publish the draft to keep them.";
const elsewhere = "The draft was changed elsewhere, and no case was saved. Save again.";

const answer = runOf([
  { id: "root", name: "x", at: 1, input: { a: 1 }, output: { done: true } },
  { id: "get", parent: "root", name: "kv/get", at: 2, task: false, mode: "mocked", input: { k: 1 }, output: { v: 1 } },
]);
const late = { n: 1, name: "Late", answer };
const saved = { name: "Late", input: { a: 1 }, answers: { "kv/get": [{ input: { k: 1 }, output: { v: 1 } }] } };

let server: ReturnType<typeof fakeDrafts>;
let answerFiles: () => Response | Promise<Response>;

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
  server.auto = true;
  answerFiles = () => Response.json({ files: {} });
  const drafts = fetch;
  vi.stubGlobal("fetch", (asked: string, init?: RequestInit) =>
    asked.startsWith("/files") ? Promise.resolve(answerFiles()) : drafts(asked, init),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A page that read the draft holding `overlay`, with its store and the save. */
async function page(overlay: Readonly<Record<string, string | null>> = {}) {
  vi.resetModules();
  server.held = { version: ++server.last, overlay };
  const store = await import("../../../../src/draft/store.js");
  const { saveCases } = await import("../../../../src/task/test-panel/save/save.js");
  await store.loadDraft();
  return { ...store, save: (...tests: (typeof late)[]) => saveCases("tasks/x", tests) };
}

test("a test is saved as the case that replays it, by its name, beside the draft's other files", async () => {
  const { save } = await page({ "tasks/y/task.ts": "y" });
  expect(await save(late)).toEqual({ news });
  const { [cases + "late.json"]: text, ...others } = server.held?.overlay ?? {};
  expect(others).toEqual({ "tasks/y/task.ts": "y" });
  expect(parseCase(text ?? "")).toEqual({ case: { ...saved, live: [], expect: { done: true } } });
});

test("two tests are saved in one write, neither over a case that Published or the draft has", async () => {
  answerFiles = () => Response.json({ files: { [cases + "late.json"]: "{}", [cases + "gone.json"]: "{}" } });
  const { save } = await page({ [cases + "late-2.json"]: "{}", [cases + "gone.json"]: null });
  expect(await save(late, { ...late, n: 2, name: "Gone" })).toEqual({
    news: "Saved 2 cases to the draft. Publish the draft to keep them.",
  });
  expect(server.puts).toHaveLength(1);
  expect(Object.keys(server.held?.overlay ?? {}).sort()).toEqual(
    ["gone.json", "late-2.json", "late-3.json"].map(file => cases + file),
  );
  // A case the draft deletes leaves its file name free.
  expect(server.held?.overlay[cases + "gone.json"]).toContain('"name": "Gone"');
  expect(server.held?.overlay[cases + "late-2.json"]).toBe("{}");
});

test("nothing is saved when the trace of one test makes no case, which is said of that test", async () => {
  const redacted = runOf([{ id: "root", name: "x", at: 1, input: { a: 1 } }]);
  let deep: Record<string, unknown> = {};
  for (let level = 0; level < 200; level++) {
    deep = { deep };
  }
  const nested = runOf([{ id: "root", name: "x", at: 1, input: deep, output: {} }]);
  const { save } = await page();
  expect(await save(late, { ...late, n: 2, answer: redacted }, { ...late, n: 3, answer: nested })).toEqual({
    faults: new Map([
      [2, "The trace does not hold the inputs and outputs a case needs"],
      [3, expect.stringMatching(/^The case breaks the rule of a case: ./) as string],
    ]),
  });
  expect(server.puts).toHaveLength(0);
});

test.each([
  [409, "conflict", elsewhere],
  [403, "publish_off", "The server refused this: publish_off"],
])("a write refused with %i %s says so and leaves nothing pending", async (status, code, refusal) => {
  server.auto = false;
  const { save, draftState } = await page();
  const saving = save(late);
  await settle();
  server.puts[0]?.refuse(status, code);
  expect(await saving).toEqual({ refusal });
  await vi.advanceTimersByTimeAsync(5000);
  expect(server.puts).toHaveLength(1);
  expect(draftState()).toMatchObject({ saving: false, files: new Map() });
});

test("nothing is written when the files cannot be read, nor beside a change that is not stored", async () => {
  const { save, typed } = await page();
  answerFiles = () => Response.json({ code: "internal" }, { status: 500 });
  expect(await save(late)).toEqual({ refusal: "The files could not be read: internal" });
  answerFiles = () => Response.json({ files: {} });
  typed("tasks/y/task.ts", "y", undefined);
  expect(await save(late)).toEqual({ refusal: "Another change is not stored yet. Save again once it is." });
  expect(server.puts).toHaveLength(0);
});

test("nothing is written when another commit was deployed while the files were read", async () => {
  const { save, loadDraft } = await page();
  const { promise, resolve } = Promise.withResolvers<Response>();
  answerFiles = () => promise;
  const saving = save(late);
  server.commit = "c1";
  await loadDraft();
  resolve(Response.json({ files: {} }));
  expect(await saving).toEqual({ refusal: elsewhere });
  expect(server.puts).toHaveLength(0);
});
