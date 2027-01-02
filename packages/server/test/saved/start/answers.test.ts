import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import type { JsonObject } from "@quasit/core";

import { prepareStart } from "../../../dist/saved/start/prepare.js";
import type { GivenAnswer } from "../../../src/durable/frames/saved-run/body.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask } from "../../support/durable/saves.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { mail } from "../../support/saved/operations.js";
import { id } from "../../support/saved/saving.js";
import { clockId, startingWorkspace, storeId } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

const closed = (properties: JsonObject): JsonObject => ({
  ...{ type: "object", properties, required: Object.keys(properties) },
  additionalProperties: false,
});
const text = { type: "string" };
const source = "export default () => ({});\n";
const sending = { input: closed({ to: text }), output: closed({ sent: text }) };
const edits = [
  { ...createTask("rated", source), outputSchemaText: JSON.stringify(closed({ level: text })) },
  {
    ...createTask("caller", source, [
      { alias: "rate", select: "rated" },
      { alias: "send", select: "mail/send" },
      { alias: "draft", select: "mail/draft", expected: sending },
      { alias: "kept", select: "kv/get", with: { namespace: "notes" } },
    ]),
    inputSchemaText: JSON.stringify(closed({ ticket: text })),
  },
];

withPostgres("the answers that a test is given", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** Starts a test of a task that calls another one, a tool that is listed, one that is expected and a builtin. */
  async function testing() {
    const workspace = await startingWorkspace(url(), opening);
    const { answers, mailId, proven, requesting, save } = workspace;
    answers.set(mailId, {
      ...{ state: "listed", destination: mail.address, contracts: "1" },
      tools: [{ tool: "send", description: "", ...sending }],
    });
    const { draftId } = completed(await save({ edits })).result;
    const root = id(taskIdOf("caller"));
    const saved = { ...workspace, draftId, proven: (scope: Parameters<typeof proven>[0]) => proven(scope, draftId) };
    const started = async (input: JsonObject, ...given: readonly GivenAnswer[]) => {
      const test = await provenTest(saved, { root, given: { input, answers: given } });
      const preparing = await prepareStart(requesting, randomUUID(), test);
      return preparing.state === "refused" ? preparing.refusals : preparing.state;
    };
    const connected = { kind: "connection", id: id(mailId) } as const;
    const targets = {
      task: { kind: "task", id: id(taskIdOf("rated")) },
      listed: { ...connected, tool: "send" },
      expected: { ...connected, tool: "draft" },
      builtin: { kind: "builtin", id: storeId },
      uncalled: { kind: "builtin", id: clockId },
      gone: { kind: "task", id: id("gone") },
    } as const;
    return { started, root, targets };
  }

  it("are held to what the thing gives that they stand for", async () => {
    const { started, root, targets } = await testing();
    const { task, listed, expected, builtin, uncalled, gone } = targets;
    const input = { ticket: "a" };
    const mock = (target: GivenAnswer["target"], output: JsonObject) => ({ kind: "mock", target, output }) as const;
    const misfit = { code: "schema_mismatch", message: "is missing" };
    expect(
      await started(
        input,
        ...[mock(task, {}), mock(listed, {}), mock(expected, {}), mock(builtin, {}), mock(uncalled, { any: 1 })],
      ),
    ).toEqual([
      { ...misfit, ...task, pointer: "/output/level" },
      { ...misfit, ...listed, pointer: "/output/sent" },
      { ...misfit, ...expected, pointer: "/output/sent" },
      { ...misfit, ...builtin, pointer: "/output/found" },
    ]);
    const recorded = { kind: "recorded", target: listed, input: { to: "a", cc: "b" }, output: { sent: "" } } as const;
    expect(await started({}, recorded, mock(gone, {}))).toEqual([
      { code: "input_refused", kind: "task", id: root, pointer: "/ticket", message: "is missing" },
      { code: "schema_mismatch", ...listed, pointer: "/input/cc", message: "is not in the schema" },
      { code: "broken_target", ...gone },
    ]);
    expect(await started(input, mock(task, { level: "a" }), { ...recorded, input: { to: "a" } })).toBe("ready");
  });
});
