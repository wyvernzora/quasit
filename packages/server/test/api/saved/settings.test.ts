import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import type { Sender } from "@quasit/api";
import { changeSettings, readLiveSettings, type SettingsChangeRequest } from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { apiWorkspace, posted, there, watchedLogs } from "../../support/saved/api.js";
import { mail, token } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

const object = { type: "object" };

/** A request by an operator who has just read. */
async function requestBy(via: Sender, changes: readonly object[], given: Partial<SettingsChangeRequest> = {}) {
  const { heads, ownerGeneration, requestWindow } = await readLiveSettings({ via });
  const { installationId, restoreEpoch, liveId } = heads;
  const seen = { installationId, restoreEpoch, ownerGeneration, liveId };
  const requestId = `${requestWindow}.${randomUUID()}`;
  return { ...seen, requestId, intent: "configure", changes, ...given } as SettingsChangeRequest;
}

/** Change the settings as they are now. One that is not carried out fails the test. */
async function changed(via: Sender, changes: readonly object[], intent: SettingsChangeRequest["intent"] = "configure") {
  const outcome = await changeSettings(await requestBy(via, changes, { intent }), { via });
  if (outcome.state !== "completed") {
    throw new Error("The change is " + outcome.state);
  }
  return outcome;
}

withPostgres("the settings of the saved workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("sets a connection with its secret and restricts it, and tells nobody the secret", async () => {
    const { via: sender, operations } = await apiWorkspace(url(), opening);
    const answers: unknown[] = [];
    const via: Sender = async (path, request) => {
      const body = await sender(path, request);
      answers.push(body);
      return body;
    };
    const endLogs = watchedLogs();
    const connection = { ...mail, tools: ["send", "read"] };
    const connected = await changed(via, [connection, token]);
    const connectionId = there(connected.result.created[0]);
    expect(connected.result).toMatchObject({ rule: "configuration", created: [connectionId, null], blocked: [] });

    operations.offer(connectionId, mail.name);
    operations.answers.set(connectionId, {
      ...{ state: "listed", destination: mail.address, contracts: "1" },
      tools: [{ tool: "send", description: "", input: object, output: object }],
    });
    const task = {
      ...createTask("notify", "export default () => ({});\n", [{ alias: "send", select: "mail/send" }]),
      inputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}',
    };
    const { notify } = await operations.publishTasks([task]);
    const taskId = there(notify?.taskId);
    const producer = { kind: "schedule", cron: "0 8 * * *" };
    const workflow = { name: "daily", enabled: true, taskId, producer };
    const workflowId = there((await changed(via, [{ op: "setWorkflow", ...workflow }])).result.created[0]);

    const { op, ...less } = { ...connection, connectionId, tools: ["read"] };
    const restricted = await changed(via, [{ op, ...less }], "restrict");
    expect(restricted.result).toMatchObject({ rule: "restriction", created: [null], blocked: [workflowId] });

    expect(await readLiveSettings({ via })).toEqual({
      ...{ heads: restricted.heads, settingsId: restricted.result.settingsId, ownerGeneration: "0" },
      requestWindow: expect.any(String) as string,
      connections: [less],
      workflows: [
        {
          ...{ ...workflow, workflowId, folder: null, input: {}, overlap: false },
          producer: { ...producer, timezone: "UTC" },
        },
      ],
      server: { limits: {}, captureConversation: false, maxSessions: null, failureTaskId: null },
      secrets: ["token"],
      installation: { isUnread: false, unbuilt: [] },
    });

    const written = endLogs();
    const rows = JSON.stringify(await operations.rows());
    // A row shows bytes in hexadecimal, as those of the settings are, which name the account.
    expect(rows).toContain(Buffer.from(token.account).toString("hex"));
    for (const value of [token.value, Buffer.from(token.value).toString("hex")]) {
      expect(JSON.stringify([answers, written])).not.toContain(value);
      expect(rows).not.toContain(value);
    }
  });

  it("answers the first result to a retry, and refuses what was decided on something older", async () => {
    const { via } = await apiWorkspace(url(), opening);
    const first = await requestBy(via, [mail, token]);
    const done = await changeSettings(first, { via });
    await changed(via, [{ op: "deleteSecret", name: "token" }]);
    const again = await changeSettings(first, { via });
    expect({ ...again, heads: done.heads }).toEqual(done);
    expect(again.heads.liveId).not.toBe(done.heads.liveId);

    const nothing = [{ op: "removeWorkflow", workflowId: "nobody" }];
    const { heads } = again;
    const stale = (precondition: string, expected: string, actual: string) => ({
      status: 409,
      body: { code: "conflict", reason: "stale", heads, failed: { precondition, expected, actual } },
    });
    const rejected = { code: "rejected", rejections: [{ code: "unknown_workflow", change: 0 }] };
    for (const [given, refused] of [
      [{ liveId: first.liveId }, stale("liveId", first.liveId, heads.liveId)],
      [{ ownerGeneration: "7" }, stale("ownerGeneration", "7", "0")],
      [{}, { status: 422, body: rejected }],
    ] as const) {
      await expect(changeSettings(await requestBy(via, nothing, given), { via })).rejects.toMatchObject(refused);
    }
  });

  it("says where a secret is wrong, and nothing of what it is", async () => {
    const { via, appWith, operations } = await apiWorkspace(url(), opening);
    const before = await operations.rows();
    const value = "s3cr3t-value";
    const wrong: [object, string, string][] = [
      [{ ...token, value: `${value}\n` }, "secret_value", "/changes/0/value"],
      [{ ...token, name: `my ${value}` }, "secret_name", "/changes/0/name"],
      [{ ...mail, auth: { ...mail.auth, secret: `Bearer ${value}` } }, "secret_name", "/changes/0/auth/secret"],
      [{ ...token, [value]: value }, "malformed", "/changes/0"],
      [{ ...token, op: value }, "malformed", "/changes/0"],
      [{ ...token, value: [value] }, "malformed", "/changes/0/value"],
    ];
    const endLogs = watchedLogs();
    for (const [change, reason, pointer] of wrong) {
      const text = JSON.stringify(await requestBy(via, [change]));
      const { status, body } = await posted(appWith(), "/v2/settings/changes", [text]);
      expect([status, body]).toEqual([400, { code: "invalid", reason, pointer }]);
    }
    expect(endLogs()).toEqual([]);
    expect(await operations.rows()).toEqual(before);
  });
});
