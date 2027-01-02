import { expect, it, vi } from "vitest";

import type { Sender } from "@quasit/api";
import {
  activateReview,
  readLiveSettings,
  readSavedRun,
  readSelection,
  readWorkspace,
  type StartRequest,
} from "@quasit/api/internal";

import { createTask } from "../../support/durable/saves.js";
import { there } from "../../support/saved/api.js";
import { setIdOf, taskIdOf } from "../../support/saved/by-name.js";
import { changed, commandId, finished, opened, published, saved, started } from "../../support/saved/commands.js";
import { mailServer } from "../../support/saved/run-host.js";
import { takingItems } from "../../support/saved/starting.js";
import { openedServer, ownDatabase } from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 90_000 });

const asking = `import type { Context } from "./types.js";
export default (input: any, { tools }: Context) => tools.callee(input);
`;
/** A task that answers with what its tool `callee` gave, or with its own name where it has none. */
const calling = (name: string, callee?: string) => ({
  ...(callee === undefined
    ? createTask(name, `export default () => ({ of: "${name}" });\n`)
    : createTask(name, asking, [{ alias: "callee", select: callee }])),
  ...takingItems,
});

const ended = (via: Sender, runId: string) =>
  vi.waitFor(
    async () => {
      const run = await readSavedRun(runId, { via });
      expect(run.run.status).toBe("succeeded");
      return run;
    },
    { timeout: 20_000, interval: 50 },
  );

const ran = async (via: Sender, start: StartRequest["start"]) => ended(via, await started(via, start));

/** What the draft or what is live has, as it is called now. */
async function listed(via: Sender, activationId?: string) {
  const asked = { taskIds: [], caseIds: [], list: {}, ...(activationId !== undefined && { activationId }) };
  const { tasks = [] } = (await readSelection(asked, { via })).list ?? {};
  return new Map(tasks.map(({ taskId, name, setId }) => [taskId, { name, setId }]));
}

it("goes on with a run, an automation and a caller while their task gets another name and another set", async () => {
  const { via } = await openedServer((await ownDatabase()).url);
  const mail = await mailServer();
  await changed(via, [
    { op: "setConnection", name: "mail", driver: "mcp", address: mail.url, auth: null, tools: "all" },
  ]);
  await saved(via, [calling("letters/tell", "mail/send"), calling("caller", "letters/tell")]);
  await published(via);
  const taskId = taskIdOf("letters/tell");
  const automation = { name: "daily", enabled: true, taskId, producer: { kind: "schedule", cron: "@yearly" } };
  const { result } = await changed(via, [{ op: "setAutomation", ...automation, setId: setIdOf("letters") }]);
  const start = { kind: "automation", automationId: there(result.created[0]) } as const;

  const before = (await readWorkspace({ via })).heads;
  mail.meanwhile(() =>
    saved(via, [
      { op: "createSet", setId: setIdOf("post"), name: "post" },
      { op: "renameTask", taskId, name: "say" },
      { op: "moveTask", taskId, setId: setIdOf("post") },
    ]),
  );
  const during = await ran(via, start);
  expect(during.run.task).toBe("letters/tell");
  const { heads } = await readWorkspace({ via });
  expect(heads).toEqual({ ...before, labelSeq: "2", visibleSeq: expect.any(String) as string });
  const label = { name: "say", setId: setIdOf("post") };
  expect([await listed(via), await listed(via, heads.liveId)].map(tasks => tasks.get(taskId))).toEqual([label, label]);

  expect((await ran(via, start)).run.task).toBe("post/say");
  expect(await ran(via, { kind: "task", taskId: taskIdOf("caller"), input: {} })).toMatchObject({
    tree: { calls: [{ children: [{ name: "post/say", target: { kind: "task", id: taskId } }] }] },
  });
  expect(mail.calls).toHaveLength(3);

  await saved(via, [{ op: "renameSet", setId: setIdOf("letters"), name: "mail" }]);
  const { sets } = await readWorkspace({ via });
  expect(sets.find(({ setId }) => setId === setIdOf("letters"))?.name).toBe("mail");
  expect((await readLiveSettings({ via })).automations).toMatchObject([{ setId: setIdOf("letters") }]);
});

it("runs each of two tasks that have one name once a rollback brought the first of them back", async () => {
  const { via } = await openedServer((await ownDatabase()).url);
  const tasks = [calling("one"), calling("two"), calling("asks-one", "one"), calling("asks-two", "two")];
  const { tasks: versions } = await saved(via, tasks);
  await published(via);
  const { liveId: targetId } = (await readWorkspace({ via })).heads;
  const gone = ["asks-one", "one"].map(name => ({
    op: "deleteTask",
    taskId: taskIdOf(name),
    cases: [],
    confirm: true,
  }));
  await saved(
    via,
    gone,
    versions.filter(({ taskId }) => gone.some(one => one.taskId === taskId)),
  );
  await published(via);
  await saved(via, [{ op: "renameTask", taskId: taskIdOf("two"), name: "one" }]);

  const back = await opened(via, { operation: "rollback", targetId });
  await finished(via, back.reviewId);
  const rollback = { operation: "rollback", reviewId: back.reviewId, targetId, message: "" } as const;
  await activateReview({ ...rollback, requestId: await commandId(via) }, { via });
  const live = await listed(via, (await readWorkspace({ via })).heads.liveId);
  expect(["one", "two"].map(name => live.get(taskIdOf(name))?.name)).toEqual(["one", "one"]);
  for (const name of ["one", "two"]) {
    const run = await ran(via, { kind: "task", taskId: taskIdOf("asks-" + name), input: {} });
    expect(run).toMatchObject({ tree: { calls: [{ output: { of: name }, children: [{ name: "one" }] }] } });
  }
});
