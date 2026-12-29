import { expect, onTestFinished, test, vi } from "vitest";

import { ApiError } from "../../../src/api/client.js";
import type { SettingsAnswer, Workflow } from "../../../src/settings/document.js";
import type { SettingsStore } from "../../../src/settings/use-document.js";
import { conflictOf, sameJson } from "../../../src/workflow/config/conflict.js";
import { formOf } from "../../../src/workflow/config/form.js";
import { saveForm } from "../../../src/workflow/config/save.js";
import { settingsOf } from "../../support/settings.js";

const workflow: Workflow = {
  id: "w1",
  name: "digest",
  task: "reporting/digest",
  trigger: { source: "schedule", with: { cron: "@daily" } },
  input: { tags: ["a", "b"] },
  enabled: true,
};
const answer = (workflows: Workflow[], version = 3): SettingsAnswer => ({
  version,
  settings: settingsOf({ workflows }),
  problems: [],
});
const none = { input: undefined, settings: undefined };

test("JSON values are the same whatever the order of their keys, and differ in anything else", () => {
  expect(sameJson({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
  expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  expect(sameJson([1, 2], [2, 1])).toBe(false);
  expect(sameJson({ 0: 1 }, [1])).toBe(false);
  expect(sameJson({ a: "1" }, { a: 1 })).toBe(false);
});

test("a workflow changed or gone in the settings stops a save of the form that read it; a new one never does", () => {
  const base = formOf(workflow).base;
  expect(conflictOf(answer([{ ...workflow, enabled: true, name: "digest" }]), base)).toBeUndefined();
  expect(conflictOf(answer([{ ...workflow, name: "digest-2" }]), base)).toBe("changed");
  expect(conflictOf(answer([]), base)).toBe("gone");
  const fresh = { name: base.name, task: base.task, trigger: base.trigger, enabled: true };
  expect(conflictOf(answer([]), fresh)).toBeUndefined();
});

const store = (held: SettingsAnswer, outcome: unknown) => {
  const write = vi.fn(() => Promise.resolve(outcome));
  return { settings: { state: { answer: held }, write } as unknown as SettingsStore, write };
};

test("a save whose workflow changed on the server writes nothing and says so", async () => {
  const { settings, write } = store(answer([{ ...workflow, name: "renamed" }]), {});
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(await saveForm(settings, { form, fields: none, base: workflow, keys: [] })).toEqual({ conflict: "changed" });
  expect(write).not.toHaveBeenCalled();
});

test("a write refused 409 asks for the settings read again over the version it was sent with", async () => {
  const { settings, write } = store(answer([workflow], 7), { error: new ApiError(409, "conflict", undefined) });
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(await saveForm(settings, { form, fields: none, base: workflow, keys: [] })).toEqual({ reread: 7 });
  expect(write).toHaveBeenCalledWith({
    version: 7,
    settings: settingsOf({ workflows: [{ ...workflow, name: "digest-2" }] }),
  });
});

test("what the form does not draw, switched or added on the server since, neither stops a save nor is written over", async () => {
  const switched = { ...workflow, enabled: false, owner: "ops" } as Workflow;
  const { settings, write } = store(answer([switched]), { answer: answer([]) });
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(conflictOf(answer([switched]), form.base)).toBeUndefined();
  expect(await saveForm(settings, { form, fields: none, base: workflow, keys: [] })).toMatchObject({
    saved: { enabled: false },
  });
  expect(write).toHaveBeenCalledWith({
    version: 3,
    settings: settingsOf({ workflows: [{ ...switched, name: "digest-2" }] }),
  });
});

test("a folder or an input the form clears is stored cleared, not kept from the workflow stored", async () => {
  const filed = { ...workflow, folder: "ops" };
  const { settings, write } = store(answer([filed]), { answer: answer([]) });
  await saveForm(settings, { form: { ...formOf(filed), folder: "", input: "" }, fields: none, base: filed, keys: [] });
  const cleared = { id: "w1", name: "digest", task: workflow.task, trigger: workflow.trigger, enabled: true };
  expect(write).toHaveBeenCalledWith({ version: 3, settings: settingsOf({ workflows: [cleared] }) });
});

/** A write the server did not answer, as the store settles it once it has read the settings again. */
const lost = (reread: { answer: SettingsAnswer } | { error: string }) => ({
  error: new DOMException("The operation timed out.", "TimeoutError"),
  reread,
});

test("a write with no answer that the server stored settles as stored, and the form on the stored workflow has no conflict", async () => {
  const renamed = { ...workflow, name: "digest-2" };
  const { settings } = store(answer([workflow], 3), lost({ answer: answer([renamed], 4) }));
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(await saveForm(settings, { form, fields: none, base: workflow, keys: [] })).toEqual({
    unanswered: { saved: renamed, id: "w1" },
  });
  // The draft sent still reads the workflow as it was, so it must give way to the one stored, or its next save would
  // call the user's own write a change on the server.
  expect(conflictOf(answer([renamed], 4), form.base)).toBe("changed");
  expect(conflictOf(answer([renamed], 4), formOf(renamed).base)).toBeUndefined();
});

test("a write with no answer that the server did not store settles as not stored, and what was typed saves again", async () => {
  const { settings } = store(answer([workflow], 3), lost({ answer: answer([workflow], 3) }));
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(await saveForm(settings, { form, fields: none, base: workflow, keys: [] })).toEqual({ unanswered: undefined });
  expect(conflictOf(answer([workflow], 3), form.base)).toBeUndefined();
});

const fresh = { name: "weekly", task: workflow.task, trigger: workflow.trigger, enabled: true };
const mine = "6f1c2b9e-3d4a-4e8b-9c7d-1a2b3c4d5e6f";
/** Give a new workflow `mine` as its ID, as a page in a secure context does. */
const ided = () => {
  vi.spyOn(crypto, "randomUUID").mockReturnValue(mine);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
};

test("a new workflow is sent with an ID of its own and opens under it once stored", async () => {
  ided();
  const sent = { id: mine, ...fresh };
  const { settings, write } = store(answer([workflow]), { answer: answer([workflow, sent], 4) });
  expect(await saveForm(settings, { form: formOf(fresh), fields: none, base: undefined, keys: [] })).toEqual({
    saved: sent,
    id: mine,
  });
  expect(write).toHaveBeenCalledWith({ version: 3, settings: settingsOf({ workflows: [workflow, sent] }) });
});

test("a new workflow with no answer is stored exactly when the settings read again hold its own ID", async () => {
  ided();
  const other = { ...fresh, id: "0b8e7d6c-5f4a-4b3c-8d2e-1f0a9b8c7d6e", enabled: false };
  const theirs = store(answer([workflow]), lost({ answer: answer([workflow, other]) }));
  expect(await saveForm(theirs.settings, { form: formOf(fresh), fields: none, base: undefined, keys: [] })).toEqual({
    unanswered: undefined,
  });
  const stored = store(answer([workflow]), lost({ answer: answer([workflow, other, { id: mine, ...fresh }]) }));
  expect(await saveForm(stored.settings, { form: formOf(fresh), fields: none, base: undefined, keys: [] })).toEqual({
    unanswered: { saved: { id: mine, ...fresh }, id: mine },
  });
});

test("without randomUUID a new workflow is sent with no ID, takes the one stored, and with no answer is not known stored", async () => {
  vi.stubGlobal("crypto", {});
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const created = { ...fresh, id: "w9" };
  const { settings, write } = store(answer([workflow]), { answer: answer([workflow, created], 4) });
  expect(await saveForm(settings, { form: formOf(fresh), fields: none, base: undefined, keys: [] })).toEqual({
    saved: fresh,
    id: "w9",
  });
  expect(write).toHaveBeenCalledWith({
    version: 3,
    settings: { ...settingsOf(), workflows: [workflow, fresh] },
  });
  const unknown = store(answer([workflow]), lost({ answer: answer([workflow, created]) }));
  expect(await saveForm(unknown.settings, { form: formOf(fresh), fields: none, base: undefined, keys: [] })).toEqual({
    unanswered: undefined,
  });
});

test("a write with no answer whose read after it fails says both", async () => {
  const { settings } = store(answer([workflow], 3), lost({ error: "unavailable" }));
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(await saveForm(settings, { form, fields: none, base: workflow, keys: [] })).toEqual({
    refused: "The server did not answer, and the settings could not be read again: unavailable",
  });
});
