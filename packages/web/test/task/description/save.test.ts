import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { lostText } from "../../../src/task/description/save.js";
import { fakeDrafts, settle } from "../../support/fake-drafts.js";

const path = "tasks/x/task.yaml";
const published = "driver: x # kept\ndescription: Old words\n";
const changedNews = "Changed the description of x in the draft. It applies when you publish.";
const waiting = "Another change is not stored yet. Save again once it is.";
const moved = "The draft changed meanwhile, so the description is not changed. Save it again.";
const changed = "driver: x # kept\ndescription: New words\n";

let server: ReturnType<typeof fakeDrafts>;
let answerFiles: () => Response | Promise<Response>;

beforeEach(() => {
  vi.useFakeTimers();
  server = fakeDrafts();
  answerFiles = () => Response.json({ files: { [path]: published } });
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
  const store = await import("../../../src/draft/store.js");
  const { saveDescription } = await import("../../../src/task/description/save.js");
  await store.loadDraft();
  return { ...store, save: (typed?: string) => saveDescription({ name: "x", path: "tasks/x" }, typed) };
}

test("a description is saved over Published's file in one write, which starts the draft", async () => {
  server.auto = true;
  const { save, draftState } = await page();
  expect(await save("New words")).toEqual({ news: "Started a draft. " + changedNews });
  expect(server.puts).toHaveLength(1);
  expect(Object.fromEntries(draftState().files)).toEqual({ [path]: changed });
});

test("a description is saved over the draft's own file, beside its others", async () => {
  server.auto = true;
  const { save } = await page({ [path]: "description: Draft words\n", "tasks/y/task.ts": "y" });
  expect(await save("New words")).toEqual({ news: changedNews });
  expect(server.held?.overlay).toEqual({ [path]: "description: New words\n", "tasks/y/task.ts": "y" });
});

test("a description put back to Published's takes the file out of the draft", async () => {
  server.auto = true;
  const { save } = await page({ [path]: changed });
  expect(await save("Old words")).toEqual({ news: "The description of x is as published again." });
  expect(server.held?.overlay).toEqual({});
});

test.each([
  [409, "conflict", "The server refused this: conflict"],
  [409, "workspace_busy", "The server refused this: workspace_busy"],
  [403, "publish_off", "The server refused this: publish_off"],
])("a write refused with %i %s says so and leaves nothing pending", async (status, code, refusal) => {
  const { save, draftState } = await page();
  const saved = save("New words");
  await settle();
  server.puts[0]?.refuse(status, code);
  expect(await saved).toEqual({ refusal });
  await vi.advanceTimersByTimeAsync(5000);
  expect(server.puts).toHaveLength(1);
  expect(draftState()).toMatchObject({ saving: false, failure: undefined, files: new Map() });
});

test("nothing is written while something typed is not stored, and the typed text is", async () => {
  const { save, typed } = await page();
  server.auto = true;
  typed(path, "description: Typed words\n", published);
  expect(await save("New words")).toEqual({ refusal: waiting });
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.puts).toHaveLength(1);
  expect(server.held?.overlay).toEqual({ [path]: "description: Typed words\n" });
});

test("a description that a text typed during its write replaces is not reported as saved", async () => {
  const { save, typed } = await page();
  const saved = save("New words");
  await settle();
  typed(path, "description: Typed words\n", published);
  server.auto = true;
  server.puts[0]?.answer();
  expect(await saved).toEqual({ refusal: moved });
  await settle();
  expect(server.held?.overlay).toEqual({ [path]: "description: Typed words\n" });
});

test("nothing is written when the files cannot be read, or the file cannot be edited", async () => {
  const { save } = await page();
  answerFiles = () => Response.json({ code: "internal" }, { status: 500 });
  expect(await save("New words")).toEqual({ refusal: "The files could not be read: internal" });
  answerFiles = () => Response.json({ files: { [path]: "description: &a words\n" } });
  expect(await save("New words")).toEqual({ refusal: expect.stringContaining("in the Code tab") as string });
  expect(server.puts).toHaveLength(0);
});

/** Hold the answer to the read of the files until the function it returns is called. */
function holdFiles() {
  const { promise, resolve } = Promise.withResolvers<Response>();
  const answer = answerFiles();
  answerFiles = () => promise;
  return () => {
    resolve(answer);
  };
}

test("a description is not saved over a text typed and stored while the files were read", async () => {
  server.auto = true;
  const { save, typed } = await page();
  const release = holdFiles();
  const saved = save("New words");
  typed(path, "description: Typed words\n", published);
  await vi.advanceTimersByTimeAsync(1000);
  release();
  expect(await saved).toEqual({ refusal: moved });
  expect(server.held?.overlay).toEqual({ [path]: "description: Typed words\n" });
});

test("a description is not saved into a draft that moved to another commit while the files were read", async () => {
  server.auto = true;
  const { save, loadDraft } = await page();
  const release = holdFiles();
  const saved = save("New words");
  server.commit = "c1";
  await loadDraft();
  release();
  expect(await saved).toEqual({ refusal: moved });
  expect(server.puts).toHaveLength(0);
});

test("a description that a revert during its write takes out is not reported as saved", async () => {
  const { save, revertAll } = await page();
  const saved = save("New words");
  await settle();
  revertAll(() => undefined);
  server.auto = true;
  server.puts[0]?.answer();
  expect(await saved).toEqual({ refusal: moved });
  await settle();
  expect(server.held?.overlay).toEqual({});
});

test("a description is not saved beside another file's change that could not be stored", async () => {
  const { save, typed } = await page();
  typed("tasks/y/task.ts", "y", undefined);
  await vi.advanceTimersByTimeAsync(1000);
  server.puts[0]?.refuse(409, "workspace_busy");
  await settle();
  server.auto = true;
  expect(await save("New words")).toEqual({ refusal: waiting });
  expect(server.puts).toHaveLength(1);
});

test("a description is not saved into a file the draft deletes", async () => {
  server.auto = true;
  const { save } = await page({ [path]: null });
  expect(await save("New words")).toEqual({
    refusal: "The draft deletes this task.yaml, so its description cannot be changed.",
  });
  expect(server.puts).toHaveLength(0);
});

test("a field that goes as another commit is shown says that its text was not saved, if it held any", () => {
  expect(lostText("x", { unsaved: true, moved: true })).toBe("The description of x was not saved.");
  expect(lostText("x", { unsaved: false, moved: true })).toBeUndefined();
  expect(lostText("x", { unsaved: true, moved: false })).toBeUndefined();
});

test("a field nobody typed in asks for nothing and writes nothing", async () => {
  const { save } = await page({ [path]: changed });
  answerFiles = () => expect.fail("the files were read");
  expect(await save()).toEqual({ news: undefined });
  expect(server.puts).toHaveLength(0);
});

test.each([
  ["Published's", {}, "Old words"],
  ["the draft's", { [path]: changed }, "New words"],
  ["one of several lines, as the field shows it", { [path]: "description: |\n  Old\n  words\n" }, "Old words"],
])("a description the file holds already is not written: %s", async (_, overlay, description) => {
  server.auto = true;
  const { save } = await page(overlay);
  expect(await save(description)).toEqual({ news: undefined });
  expect(server.puts).toHaveLength(0);
});
