import { expect, test, vi } from "vitest";

import { ApiError } from "../src/api.js";
import type { SettingsAnswer, Workflow } from "../src/settings.js";
import type { SettingsStore } from "../src/use-settings.js";
import { conflictOf, sameJson } from "../src/workflow-conflict.js";
import { formOf } from "../src/workflow-form.js";
import { saveForm } from "../src/workflow-save.js";

const workflow: Workflow = {
  id: "w1",
  name: "digest",
  task: "reporting/digest",
  trigger: { source: "schedule", with: { cron: "@daily" } },
  input: { tags: ["a", "b"] },
  enabled: true,
};
const answer = (workflows: readonly Workflow[], version = 3): SettingsAnswer => ({
  version,
  settings: { workflows },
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
  expect(await saveForm(settings, form, none, workflow, [])).toEqual({ conflict: "changed" });
  expect(write).not.toHaveBeenCalled();
});

test("a write refused 409 asks for the settings read again over the version it was sent with", async () => {
  const { settings, write } = store(answer([workflow], 7), { error: new ApiError(409, "conflict", undefined) });
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(await saveForm(settings, form, none, workflow, [])).toEqual({ reread: 7 });
  expect(write).toHaveBeenCalledWith({ version: 7, settings: { workflows: [{ ...workflow, name: "digest-2" }] } });
});

test("what the form does not draw, switched or added on the server since, neither stops a save nor is written over", async () => {
  const switched = { ...workflow, enabled: false, owner: "ops" } as Workflow;
  const { settings, write } = store(answer([switched]), { answer: answer([]) });
  const form = { ...formOf(workflow), name: "digest-2" };
  expect(conflictOf(answer([switched]), form.base)).toBeUndefined();
  expect(await saveForm(settings, form, none, workflow, [])).toMatchObject({ saved: { enabled: false } });
  expect(write).toHaveBeenCalledWith({ version: 3, settings: { workflows: [{ ...switched, name: "digest-2" }] } });
});

test("a folder or an input the form clears is stored cleared, not kept from the workflow stored", async () => {
  const filed = { ...workflow, folder: "ops" };
  const { settings, write } = store(answer([filed]), { answer: answer([]) });
  await saveForm(settings, { ...formOf(filed), folder: "", input: "" }, none, filed, []);
  const cleared = { id: "w1", name: "digest", task: workflow.task, trigger: workflow.trigger, enabled: true };
  expect(write).toHaveBeenCalledWith({ version: 3, settings: { workflows: [cleared] } });
});
