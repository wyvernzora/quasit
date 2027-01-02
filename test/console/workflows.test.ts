import { assert, expect, onTestFinished, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { published, saved } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import { takingItems } from "../../packages/server/test/support/saved/starting.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";

import { openedConsole } from "./opened-console.js";

/** The modules of the console that the screens of the connections and the workflows act by. */
async function consoleModules() {
  const { emptyForm } = await import("../../packages/web/src/connections/drawer/form.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  return {
    ...{ emptyForm, settings },
    ...(await import("../../packages/web/src/connections/drawer/save.js")),
    ...(await import("../../packages/web/src/connections/page/delete.js")),
    ...(await import("../../packages/web/src/saved/members.js")),
    ...(await import("../../packages/web/src/workflow/config/drafts.js")),
    ...(await import("../../packages/web/src/workflow/config/form.js")),
    ...(await import("../../packages/web/src/workflow/config/save.js")),
    ...(await import("../../packages/web/src/workflows/list/view.js")),
    ...(await import("../../packages/web/src/workflows/live/newest.js")),
    ...(await import("../../packages/web/src/workflows/live/run-once.js")),
    ...(await import("../../packages/web/src/workflows/live/switch.js")),
  };
}

test(
  "a connection comes, a workflow is made, edited, switched off and run by hand, the connection goes",
  { timeout: 60_000 },
  async () => {
    const { via, log } = await openedConsole();
    const mail = await mailServer();
    const web = await consoleModules();
    onTestFinished(web.settings.subscribe(() => undefined));
    onTestFinished(web.live.subscribe(() => undefined));
    await vi.waitFor(() => {
      expect(web.settings.snapshot().value).toBeDefined();
    }, 10_000);

    const typed = { ...web.emptyForm, name: "mail", url: mail.url, secret: "hunter2", account: "me" };
    expect(await web.saveConnection(typed)).toMatchObject({ isSaved: true });
    const withMail = web.settings.snapshot().value;
    expect(withMail).toMatchObject({ connections: [{ name: "mail", auth: { account: "me" } }], secrets: ["mail"] });

    const { tasks } = await saved(via, [{ ...createTask("report", "export default () => ({});\n"), ...takingItems }]);
    await published(via);
    const taskId = tasks[0]?.taskId;
    const live = () => web.live.snapshot().value?.tasks;
    await vi.waitUntil(() => live()?.has(taskId ?? ""), 10_000);
    // The task takes more than it names, so its input is typed as one text.
    const fields = { input: undefined, settings: [] };
    const inputs = new Map([[taskId ?? "", { text: '{"tone":"dry"}' }]]);
    const fresh = { ...web.newForm(taskId, live()), set: { newName: "reports" }, cron: "@yearly", inputs };
    const made = await web.saveForm(fresh, fields, { action: "new", isOn: true });
    const [created] = web.settings.snapshot().value?.workflows ?? [];
    assert(created);
    expect(created).toMatchObject({ workflowId: made.createdId, set: "reports", taskId, input: { tone: "dry" } });
    expect(created.enabled).toBe(true);
    await web.saveForm({ ...web.formOf(created), name: "nightly" }, fields, { action: "edit", isOn: true });
    const workflow = { ...created, name: "nightly" };
    expect(web.settings.snapshot().value?.workflows).toEqual([workflow]);
    expect(await web.newestRun({ workflow: workflow.workflowId })).toBeNull();

    expect(web.switchedText(workflow, await web.switchWorkflow(workflow))).toContain("nightly is off now.");
    expect(web.settings.snapshot().value?.workflows).toEqual([{ ...workflow, enabled: false }]);
    expect(await web.runOnce(workflow)).toMatchObject({ kind: "now" });
    await vi.waitFor(async () => {
      expect(await web.newestRun({ workflow: workflow.workflowId })).toMatchObject({ status: "succeeded" });
    }, 20_000);
    const listed = (set?: string) => textOf(markup(web.WorkflowList, { active: false, set }));
    expect(listed()).toMatch(/All workflows 1 .*reports 1 .*nightly report /);
    expect(listed(created.setId ?? "")).toContain("nightly");
    expect(listed("")).not.toContain("nightly");

    const connection = withMail?.connections[0];
    expect(connection && (await web.deleteConnection(connection))).toMatchObject({ state: "completed" });
    expect(web.settings.snapshot().value).toMatchObject({ connections: [], secrets: [] });
    expect(JSON.stringify(log)).not.toContain("hunter2");
  },
);
