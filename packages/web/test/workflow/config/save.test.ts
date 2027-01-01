import { expect, test, vi } from "vitest";

import type { LiveSettings } from "@quasit/api/internal";

import type { WorkflowForm } from "../../../src/workflow/config/form.js";
import { goFrom } from "../../../src/workflow/config/save.js";
import { openedSettings, workflowOf } from "../../support/settings-api.js";

const nightly = workflowOf({ overlap: false });

async function opened(workflows: LiveSettings["workflows"], answer?: () => Response) {
  const server = await openedSettings({ workflows }, answer);
  const { formOf } = await import("../../../src/workflow/config/form.js");
  const { settings } = await import("../../../src/saved/settings.js");
  const { saveForm } = await import("../../../src/workflow/config/save.js");
  const save = (form: WorkflowForm, isOn = false) =>
    saveForm(form, { input: undefined, settings: undefined }, { action: "form", isOn });
  return { server, settings, form: { ...formOf(nightly), name: "weekly" }, save };
}

test("a save sends the whole workflow with what the form does not show as it is by now, a new one as on", async () => {
  const { server, settings, form, save } = await opened([nightly]);
  server.now = { ...server.now, workflows: [{ ...nightly, folder: "new", overlap: true }] };
  await settings.refresh();
  expect(await save(form)).toMatchObject({ isSaved: true });
  const { workflowId, ...typed } = { ...nightly, name: "weekly" };
  expect(server.sent[0]?.changes).toEqual([{ op: "setWorkflow", workflowId, ...typed, folder: "new", overlap: true }]);
  const { name, taskId, producer, input } = typed;
  expect(await save({ ...form, base: { name, taskId, producer, input } }, true)).toMatchObject({ createdId: "new" });
  expect(server.sent[1]?.changes).toEqual([{ op: "setWorkflow", enabled: true, name, taskId, producer, input }]);
});

test("a workflow that changed, is gone or was switched on meanwhile is not saved over unasked", async () => {
  const { server, settings, form, save } = await opened([nightly]);
  const become = (workflows: LiveSettings["workflows"]) => {
    server.now = { ...server.now, workflows };
    return settings.refresh();
  };
  const theirs = { ...nightly, input: { tone: "dry" } };
  await become([theirs]);
  expect(await save(form)).toEqual({ errors: {}, conflict: { stored: theirs } });
  await become([{ ...nightly, name: "hourly" }]);
  expect(await save(form)).toMatchObject({ conflict: { stored: { name: "hourly" } } });
  await become([]);
  expect(await save(form)).toEqual({ errors: {}, conflict: { stored: undefined } });
  await become([{ ...nightly, enabled: true }]);
  expect(await save(form)).toMatchObject({ refused: expect.stringContaining("switched on meanwhile") as string });
  expect(server.sent).toEqual([]);
  expect(await save(form, true)).toMatchObject({ isSaved: true });
  await become([{ ...nightly, name: "weekly" }]);
  expect(await save(form)).toMatchObject({ isSaved: true });
});

test.each([
  ["name", { rejections: [{ code: "workflow_name_taken", kind: "workflow", id: "w2" }] }],
  ["source", { rejections: [{ code: "unprepared_task", kind: "task", id: "claim", workflowId: "w1" }] }],
  ["task", { rejections: [{ code: "unprepared_task", kind: "task", id: "report", workflowId: "made", change: 0 }] }],
  ["with", { reason: "malformed", pointer: "/changes/0/producer/settings/queue" }],
  [undefined, { rejections: [{ code: "unprepared_task", kind: "task", id: "report", workflowId: "w2" }] }],
])("a fault stands at the field %s", async (field, details) => {
  const { form, save } = await opened([nightly], () =>
    Response.json({ code: "rejected", ...details }, { status: 422 }),
  );
  const end = await save({ ...form, kind: "poll", source: "claim", every: "60" });
  expect(Object.keys(end.errors)).toEqual(field === undefined ? [] : [field]);
  expect(end.refused === undefined).toBe(field !== undefined);
});

test("a form without a name, a task or valid JSON is not sent", async () => {
  const { server, form, save } = await opened([nightly]);
  const end = await save({ ...form, name: " weekly", task: "", inputs: new Map([["", { text: "{" }]]) });
  expect(Object.keys(end.errors)).toEqual(["name", "task", "input"]);
  expect(server.sent).toEqual([]);
});

test("a workflow is deleted only as it was shown", async () => {
  const { server } = await opened([nightly]);
  const { deleteWorkflow } = await import("../../../src/workflow/config/delete.js");
  expect(await deleteWorkflow({ ...nightly, name: "other" }, "delete")).toEqual({ state: "conflict" });
  expect(await deleteWorkflow(nightly, "delete")).toMatchObject({ state: "completed" });
  expect(server.sent.map(({ changes }) => changes)).toEqual([[{ op: "removeWorkflow", workflowId: "w1" }]]);
});

test("a workflow that changed while its deletion was asked about is asked about again as it is then", async () => {
  const changed = { ...nightly, name: "hourly" };
  const { server, settings } = await opened([changed]);
  const { notDeleted } = await import("../../../src/workflow/config/delete.js");
  const again = { asked: changed, why: expect.stringContaining("changed on the server") as string };
  expect(notDeleted({ state: "conflict" }, nightly)).toEqual(again);
  server.now = { ...server.now, workflows: [] };
  await settings.refresh();
  expect(notDeleted({ state: "conflict" }, nightly)).toEqual({ asked: nightly, why: "It is not there any more." });
});

test("a settled write opens its page only while the address is still the page that sent it", () => {
  const location = { hash: "#workflows/new" };
  vi.stubGlobal("location", location);
  goFrom("#workflows/new", "#workflows/w1/config");
  expect(location.hash).toBe("#workflows/w1/config");
  location.hash = "#runs";
  goFrom("#workflows/w1/config", "#workflows");
  expect(location.hash).toBe("#runs");
});

test("the late answer to a form that is left opens nothing over a newer one at the same address", () => {
  const location = { hash: "#workflows/new" };
  vi.stubGlobal("location", location);
  goFrom("#workflows/new", "#workflows/w1/config", false);
  expect(location.hash).toBe("#workflows/new");
});
