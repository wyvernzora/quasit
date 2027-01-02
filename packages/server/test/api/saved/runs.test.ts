import { expect, it } from "vitest";

import { checkTest, readWorkspace, requestRun, type StartRequest } from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { apiOfStarts, apiWorkspace, refusalOf, there } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

const none = { live: [], modelGrants: [] };

withPostgres("the starts of runs", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("queues one run for each request however often it is sent, and says why it queues none", async () => {
    const { via, stamp, runs, taskOf, automationId, caseId, draftId } = await apiOfStarts(url(), opening);
    const sent = async (start: StartRequest["start"]) => ({ ...(await stamp()), start });
    const test = { root: taskOf("timed"), may: none, given: { caseId } };
    const { validation } = await checkTest({ snapshotId: draftId, ...test }, { via });
    const { validationId } = there(validation);
    const runIds: string[] = [];
    for (const start of [
      { kind: "task", taskId: taskOf("greet"), input: { items: [] } },
      { kind: "automation", automationId },
      { kind: "test", snapshotId: draftId, validationId, ...test },
    ] as const) {
      const request = await sent(start);
      const first = await requestRun(request, { via });
      const { heads } = await readWorkspace({ via });
      expect(first).toMatchObject({ state: "completed", requestId: request.requestId, heads });
      expect(await requestRun(request, { via })).toEqual(first);
      runIds.push(first.state === "completed" ? first.result.runId : "");
    }
    const refused = async (start: StartRequest["start"]) => refusalOf(requestRun(await sent(start), { via }));
    expect(await refused({ kind: "automation", automationId })).toEqual({
      ...{ status: 409, code: "conflict", reason: "automation_busy" },
    });
    expect(await refused({ kind: "task", taskId: taskOf("greet"), input: { items: "s3cr3t" } })).toEqual({
      ...{ status: 422, code: "rejected" },
      refusals: [
        ...[{ code: "input_refused", kind: "task", id: taskOf("greet"), pointer: "/items", message: "must be array" }],
      ],
    });
    expect((await runs()).map(({ id }) => id)).toEqual(runIds);
  });

  it("refuses the form of a test alike where it is checked and where it is started", async () => {
    const { via, services } = await apiWorkspace(url(), opening);
    const { heads, requestWindow } = await readWorkspace({ via });
    const stamp = { installationId: services.installationId, restoreEpoch: heads.restoreEpoch };
    const asked = { root: "t1", may: none, given: { input: {}, answers: [] } };
    const target = { kind: "connection", id: "c1", tool: "send" };
    const mock = { kind: "mock", target, output: {} };
    const grant = { taskId: "t1", version: "v1", provider: "a", model: "b*", maxRequests: 1, maxTokens: 1 };
    for (const [expected, wrong] of [
      ["413 too_large ", { given: { input: { text: "x".repeat(2 ** 20) }, answers: [] } }],
      ["400 malformed ", { given: { input: { text: "\ud83d" }, answers: [] } }],
      ["400 inexact_number ", { given: { input: { n: 2 ** 60 }, answers: [] } }],
      ["400 malformed /given/answers", { given: { input: {}, answers: [mock, mock] } }],
      ["400 malformed /given", { given: { input: {}, answers: [], caseId: "c1" } }],
      ["400 malformed /may/live", { may: { live: [target, target], modelGrants: [] } }],
      ["400 malformed /may/live/0", { may: { live: [{ kind: "task", id: "t1", tool: "send" }], modelGrants: [] } }],
      ["400 malformed /may/modelGrants/0/model", { may: { live: [], modelGrants: [grant] } }],
      ["400 malformed /root", { root: "t\0" }],
      ["400 malformed ", { actor: "another@example.test" }],
    ] as const) {
      const test = { snapshotId: "d1", ...asked, ...wrong } as Parameters<typeof checkTest>[0];
      const start = { kind: "test", validationId: "e1", ...test } as const;
      const ofCheck = await refusalOf(checkTest(test, { via }));
      const ofStart = await refusalOf(requestRun({ ...stamp, requestId: `${requestWindow}.nonce-1`, start }, { via }));
      const { pointer = "" } = ofStart;
      const inTest = pointer.replace(/^\/start/, "");
      expect(ofCheck).toEqual({ ...ofStart, pointer: inTest || undefined });
      expect([ofCheck.status, ofCheck.reason, inTest].join(" ")).toBe(expected);
    }
  });
});
