import { expect, test, vi } from "vitest";

import type { LiveSettings } from "../../../src/saved/settings.js";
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
  server.now = { ...server.now, workflows: [{ ...nightly, overlap: true }] };
  await settings.refresh();
  expect(await save(form)).toMatchObject({ isSaved: true });
  const { workflowId, setId, enabled, taskId, producer, input } = nightly;
  const name = "weekly";
  const seen = { workflowId, setId, enabled, overlap: true };
  expect(server.sent[0]?.changes).toEqual([{ op: "setWorkflow", ...seen, name, taskId, producer, input }]);
  const fresh = { ...form, base: { name, setId: null, taskId, producer, input } };
  expect(await save({ ...fresh, set: { newName: "Ops" } }, true)).toMatchObject({ createdId: "new" });
  const created = { op: "setWorkflow", enabled: true, name, taskId, producer, input };
  expect(server.sent[1]?.changes).toEqual([{ ...created, setId: "ops" }]);
  await save({ ...fresh, set: { newName: "Default" } }, true);
  expect(server.sent[2]?.changes).toEqual([created]);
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
  await become([workflowOf({ overlap: false, set: null })]);
  expect(await save(form)).toMatchObject({ conflict: { stored: { set: null } } });
  const { wordsOf } = await import("../../../src/workflow/config/footer.js");
  const sets = [nightly, { ...nightly, set: null }].map(each => new Map(wordsOf(each, undefined)).get("Set"));
  expect(sets).toEqual(["ops", "Default"]);
  await become([]);
  expect(await save(form)).toEqual({ errors: {}, conflict: { stored: undefined } });
  await become([{ ...nightly, enabled: true }]);
  expect(await save(form)).toMatchObject({ refused: expect.stringContaining("switched on meanwhile") as string });
  expect(server.sent).toEqual([]);
  expect(await save(form, true)).toMatchObject({ isSaved: true });
  await become([{ ...nightly, name: "weekly" }]);
  expect(await save(form)).toMatchObject({ isSaved: true });
});

test("a set that is not there is created first, and without it the workflow is not saved", async () => {
  const { server, form, save } = await opened([nightly]);
  expect(await save({ ...form, set: { newName: "reports" } })).toMatchObject({ isSaved: true });
  const [{ edits: [edit] } = { edits: [] }] = server.saves;
  const setId = edit?.op === "createSet" ? edit.setId : undefined;
  expect(edit).toEqual({ op: "createSet", setId: expect.any(String) as string, name: "reports" });
  expect(server.sent[0]?.changes).toMatchObject([{ setId }]);
  server.refused = true;
  expect(await save({ ...form, set: { newName: "letters" } })).toMatchObject({ refused: expect.any(String) as string });
  expect(server.sent).toHaveLength(1);
});

test.each([
  ["name", { rejections: [{ code: "workflow_name_taken", kind: "workflow", id: "w2" }] }],
  ["set", { reason: "malformed", pointer: "/changes/0/setId" }],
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

test("a form without a name, one set, a task or valid JSON is not sent", async () => {
  const { server, form, save } = await opened([nightly]);
  const end = await save({
    ...form,
    name: " weekly",
    set: { newName: "a/b" },
    task: "",
    inputs: new Map([["", { text: "{" }]]),
  });
  expect(Object.keys(end.errors)).toEqual(["name", "set", "task", "input"]);
  expect(server.sent).toEqual([]);
});

test("a set with a longer name than the server takes is not sent", async () => {
  const { server, form, save } = await opened([nightly]);
  const end = await save({ ...form, set: { newName: "a".repeat(201) } });
  expect(end.errors).toEqual({ set: "The name of the set is too long. Use at most 200 characters." });
  await save({ ...form, set: { newName: "a".repeat(200) } });
  expect(server.saves).toHaveLength(1);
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
