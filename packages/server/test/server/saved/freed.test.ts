import { expect, it, vi } from "vitest";

import { cancelSavedRun, readSavedRun } from "@quasit/api/internal";

import { createTask } from "../../support/durable/saves.js";
import { there } from "../../support/saved/api.js";
import { changed, published, saved, started } from "../../support/saved/commands.js";
import { token } from "../../support/saved/operations.js";
import { mailServer } from "../../support/saved/run-host.js";
import { endOf, openedServer, ownDatabase } from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 60_000 });

const sending = createTask(
  "letter",
  `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context): Promise<any> => tools.send(input);
`,
  [{ alias: "send", select: "mail/send" }],
);

const mailAt = (address: string) => ({
  ...{ op: "setConnection", name: "mail", driver: "mcp", address, tools: ["send"] },
  auth: { header: "authorization", secret: "token", account: "the team" },
});

it("carries out runs again once the run that held them was asked to be cancelled and it was started again", async () => {
  const { url, db } = await ownDatabase();
  const mail = await mailServer();
  const first = await openedServer(url);
  await changed(first.via, [mailAt(mail.url), token]);
  await mail.listed;
  const draft = await saved(first.via, [sending]);
  await published(first.via);
  const { taskId } = there(draft.tasks[0]);
  // A run that still asks for its tools has saved nothing, so the next launch begins it anew.
  mail.present.onList = () => new Promise(() => undefined);
  const start = (to: string) => started(first.via, { kind: "task", taskId, input: { to } });
  const stuck = await start("nobody");
  const waiting = await start("someone");
  await vi.waitFor(async () => {
    const taken = "SELECT FROM dbos.workflow_status WHERE status = 'PENDING' AND workflow_uuid = ANY($1)";
    expect((await db.query(taken, [[stuck, waiting]])).rowCount).toBe(2);
  }, 20_000);
  await first.server.close();
  mail.present.onList = () => Promise.resolve();
  await db.query("UPDATE dbos.workflow_status SET recovery_attempts = 100 WHERE workflow_uuid = $1", [stuck]);

  const held = await openedServer(url);
  expect(held.server.runs).toEqual({ status: "held", reason: "no_headroom", runs: [stuck] });
  expect(await cancelSavedRun(stuck, {}, { via: held.via })).toMatchObject({ state: "recorded" });
  await held.server.close();

  const { server, via } = await openedServer(url);
  expect(server.runs).toEqual({ status: "running" });
  expect(await endOf(url, waiting)).toMatchObject({ status: "SUCCESS", root: { output: { got: { to: "someone" } } } });
  await vi.waitFor(async () => {
    expect((await readSavedRun(stuck, { via })).run.status).toBe("cancelled");
  }, 20_000);
  expect(mail.calls.map(({ input }) => input)).toEqual([{ to: "someone" }]);
  expect((await db.query("SELECT FROM dbos.operation_outputs WHERE workflow_uuid = $1", [stuck])).rowCount).toBe(0);
});
