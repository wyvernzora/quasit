import { expect, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { changed, published, saved } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import { takingItems } from "../../packages/server/test/support/saved/starting.js";

import { openedConsole } from "./opened-console.js";

/** The modules of the console that the screens of the connections and the workflows act by. */
async function consoleModules() {
  const { emptyForm } = await import("../../packages/web/src/connections/drawer/form.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  return {
    ...{ emptyForm, settings },
    ...(await import("../../packages/web/src/connections/drawer/save.js")),
    ...(await import("../../packages/web/src/connections/page/delete.js")),
    ...(await import("../../packages/web/src/workflows/live/newest.js")),
    ...(await import("../../packages/web/src/workflows/live/run-once.js")),
    ...(await import("../../packages/web/src/workflows/live/switch.js")),
  };
}

test(
  "a connection comes, a workflow goes live and runs by hand, the connection goes",
  { timeout: 60_000 },
  async () => {
    const { via, log } = await openedConsole();
    const mail = await mailServer();
    const web = await consoleModules();
    const stop = web.settings.subscribe(() => undefined);
    await vi.waitFor(() => {
      expect(web.settings.snapshot().value).toBeDefined();
    }, 10_000);

    const typed = { ...web.emptyForm, name: "mail", url: mail.url, secret: "hunter2", account: "me" };
    expect(await web.saveConnection(typed)).toMatchObject({ isSaved: true });
    const withMail = web.settings.snapshot().value;
    expect(withMail).toMatchObject({ connections: [{ name: "mail", auth: { account: "me" } }], secrets: ["mail"] });

    const { tasks } = await saved(via, [{ ...createTask("report", "export default () => ({});\n"), ...takingItems }]);
    await published(via);
    const nightly = { name: "nightly", enabled: false, taskId: tasks[0]?.taskId, input: { tone: "dry" } };
    await changed(via, [{ op: "setWorkflow", ...nightly, producer: { kind: "schedule", cron: "@yearly" } }]);
    const workflow = await vi.waitUntil(() => web.settings.snapshot().value?.workflows[0], 10_000);
    expect(workflow).toMatchObject(nightly);
    expect(await web.newestRun({ workflow: workflow.workflowId })).toBeNull();

    expect(web.switchedText(workflow, await web.switchWorkflow(workflow))).toContain("nightly is on now.");
    expect(web.settings.snapshot().value?.workflows).toEqual([{ ...workflow, enabled: true }]);
    expect(await web.runOnce(workflow)).toMatchObject({ kind: "now" });
    await vi.waitFor(async () => {
      expect(await web.newestRun({ workflow: workflow.workflowId })).toMatchObject({ status: "succeeded" });
    }, 20_000);

    const connection = withMail?.connections[0];
    expect(connection && (await web.deleteConnection(connection))).toMatchObject({ state: "completed" });
    expect(web.settings.snapshot().value).toMatchObject({ connections: [], secrets: [] });
    expect(JSON.stringify(log)).not.toContain("hunter2");
    stop();
  },
);
