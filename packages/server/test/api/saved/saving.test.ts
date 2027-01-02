import { expect, it } from "vitest";

import type { Sender } from "@quasit/api";
import { readSelection, readWorkspace, saveDraft, type SaveRequest } from "@quasit/api/internal";

import type { LinkedBinding } from "../../../src/saved/link/target.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask, principal } from "../../support/durable/saves.js";
import { apiWorkspace, posted, type seed, there } from "../../support/saved/api.js";
import { byIds } from "../../support/saved/by-name.js";
import { noMatch, saveBesideUnrelatedError, saveBreakingCaller, staleRead } from "../../support/saved/examples.js";
import { id } from "../../support/saved/saving.js";
import { withPostgres } from "../../support/store/database.js";

const path = "/v2/draft/saves";

/** The request of an example, whose ID has a made-up window, in the one that the server gives. */
async function inWindow(request: object & { readonly requestId: string }, via: Sender) {
  const { requestWindow } = await readWorkspace({ via });
  const nonce = there(request.requestId.split(".")[1]);
  return { ...request, requestId: `${requestWindow}.${nonce}` } as unknown as SaveRequest;
}

/** A save of these edits, by an author who has just read. */
async function savingNow(via: Sender, edits: readonly object[], nonce = "n1") {
  const { heads, requestWindow } = await readWorkspace({ via });
  const { installationId, restoreEpoch, draftSeq, codeSeq } = heads;
  const seen = { installationId, restoreEpoch, draftSeq, codeSeq, versions: [] };
  return { ...seen, requestId: `${requestWindow}.${nonce}`, edits: byIds(edits) } as unknown as SaveRequest;
}

const toGreet: LinkedBinding = {
  alias: "greet",
  target: { kind: "task", id: id("t1") },
};

/** The tasks of an example, in which `shout` has the tool that its source calls. */
const withTools = (tasks: Parameters<typeof seed>[1]["tasks"]) =>
  tasks.map(task => ({ ...task, tools: task.taskId === "t2" ? [toGreet] : [] }));

withPostgres("the saves of the draft", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { ...saveBreakingCaller, name: "an edit of a task that another calls", changed: ["t1"], callers: ["t2"] },
    { ...saveBesideUnrelatedError, name: "a new task with its case", changed: undefined, callers: [] },
  ])("saves $name, and reads back each text as it was sent", async ({ given, request, expected, changed, callers }) => {
    const { via } = await apiWorkspace(url(), opening, { ...given, tasks: withTools(given.tasks) });
    const sent = await inWindow(request, via);
    const saved = await saveDraft(sent, { via });
    if (saved.state !== "completed") {
      throw new Error("The save is pending");
    }
    const { result, heads, check, ...told } = saved;
    expect(told).toEqual({ state: "completed", requestId: sent.requestId, actor: principal });
    expect(heads).toEqual({ ...expected.heads, draftId: result.draftId });
    const taskIds = result.tasks.map(({ taskId }) => taskId);
    expect(check).toMatchObject({ isOfAllTasks: false, changed: changed ?? taskIds, callers });
    const caseIds = result.cases.map(({ caseId }) => caseId);
    const read = await readSelection({ taskIds, caseIds }, { via });
    expect(read.tasks).toEqual(expected.result.tasks.map((task, at) => ({ ...task, ...result.tasks[at], tools: [] })));
    expect(read.cases).toEqual(expected.result.cases.map((one, at) => ({ ...one, ...result.cases[at] })));
  });

  it.each([
    { name: "another version of what was seen", ...staleRead, status: 409, reason: "stale" },
    { name: "a replacement without a match", ...noMatch, status: 409, reason: "not_one_match" },
    {
      ...{ name: "a text that is too large", given: noMatch.given, status: 422, reason: "text_too_large" },
      request: { ...noMatch.request, edits: [{ op: "editTask", taskId: "t1", description: "x".repeat(65_537) }] },
      expected: {
        ...{ code: "rejected", heads: noMatch.given.heads },
        failed: { precondition: "textBytes", edit: 0, field: "description" },
      },
    },
  ])("refuses $name, and saves nothing", async ({ given, request, expected, status, reason }) => {
    const { via } = await apiWorkspace(url(), opening, given);
    const sent = await inWindow(request, via);
    await expect(saveDraft(sent, { via })).rejects.toMatchObject({
      status,
      body: { ...expected, reason, requestId: sent.requestId },
    });
    expect((await readWorkspace({ via })).heads).toEqual(given.heads);
  });

  it("keeps the sign of a zero in a pin and the spelling of a case, both there and back", async () => {
    const { via } = await apiWorkspace(url(), opening);
    const inputText = '{ "zone": -0, "10": "later", "2": "sooner" }';
    const tools = [{ alias: "call", target: { kind: "builtin", id: "kv/get" }, with: { zone: -0 } }];
    await saveDraft(
      await savingNow(via, [
        createTask("one", "", tools),
        { op: "createCase", taskName: "one", name: "first", inputText },
      ]),
      { via },
    );
    const { list } = await readSelection({ taskIds: [], caseIds: [], list: {} }, { via });
    const taskIds = there(list).tasks.map(({ taskId }) => taskId);
    const caseIds = there(list).cases.map(({ caseId }) => caseId);
    const { tasks, cases } = await readSelection({ taskIds, caseIds }, { via });
    expect(tasks[0]?.tools[0]?.with).toStrictEqual({ zone: -0 });
    expect(cases[0]?.inputText).toBe(inputText);
  });

  it("answers a command that is sent again with its first result, and refuses other bytes under its ID", async () => {
    const { appWith, via } = await apiWorkspace(url(), opening);
    const app = appWith();
    const text = JSON.stringify(await savingNow(via, [createTask("one")]));
    const first = await posted(app, path, [text]);
    const later = await saveDraft(await savingNow(via, [createTask("two")], "n2"), { via });
    const again = await posted(app, path, [text]);
    expect([first.status, again.status]).toEqual([200, 200]);
    const { result } = first.body as { readonly result: object };
    expect(again.body).toMatchObject({ result, heads: later.heads });
    expect(await posted(app, path, [text + " "])).toMatchObject({
      status: 409,
      body: { code: "conflict", reason: "reused" },
    });
  });

  it("refuses a name that comes twice, a member that the document does not have, and the name of a tool", async () => {
    const { appWith, via } = await apiWorkspace(url(), opening);
    const tool = { alias: "call", target: { kind: "builtin", id: "kv/get" }, revision: "r" };
    const text = JSON.stringify(await savingNow(via, [createTask("one", "", [tool])]));
    const repeated = text.replace('"versions":', '"edits":[],"versions":');
    const middle = repeated.length / 2;
    const reserved = JSON.stringify(await savingNow(via, [createTask("one"), createTask("mail/x")]));
    expect([
      await posted(appWith(), path, [repeated.slice(0, middle), repeated.slice(middle)]),
      await posted(appWith(), path, [text]),
      await posted(appWith(), path, [reserved]),
    ]).toMatchObject([
      { status: 400, body: { code: "invalid", reason: "repeated_name" } },
      { status: 400, body: { code: "invalid", reason: "malformed", pointer: "/edits/0/tools/0" } },
      { status: 422, body: { code: "rejected", reason: "reserved_name", pointer: "/edits/1/name" } },
    ]);
  });
});
