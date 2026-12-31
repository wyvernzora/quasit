import { expect, it } from "vitest";

import { accept, authority, caseAt, requestText, type Sent, taskAt } from "../../support/saved/saving.js";

const create = { op: "createTask", name: "one", source: "" };
const replace = { op: "replace", taskId: "a", oldText: "x", newText: "y" };
const tool = { alias: "call", select: "kv/get" };
const withTool = (changes: object) => ({ edits: [{ ...create, tools: [{ ...tool, ...changes }] }] });
const a = taskAt("a");
const removal = { op: "deleteTask", taskId: "a", cases: [caseAt("c")], confirm: true };

const c = caseAt("c");
const mock = { kind: "mock", select: "kv/get", outputText: "{}" };
const answers = (fixtures: readonly object[]) => ({ op: "editCase", caseId: "c", fixtures });
const withFixture = (changes: object) => ({ versions: [c], edits: [answers([{ ...mock, ...changes }])] });

const refusalOf = (body: string, by = authority) => accept(body, by).catch((error: unknown) => error);

it.each<[string, Sent, string, string]>([
  ["no edit", { edits: [] }, "malformed", "/edits"],
  ["more edits than are applied in one go", { edits: Array(201).fill(create) }, "malformed", "/edits"],
  ["an unknown operation", { edits: [{ op: "undo" }] }, "malformed", "/edits/0"],
  ["a field that no edit has", { edits: [{ ...create, actor: "admin" }] }, "malformed", "/edits/0"],
  ["a number for a sequence", { draftSeq: 41 as never, edits: [create] }, "malformed", "/draftSeq"],
  ["another spelling of a sequence", { codeSeq: "041", edits: [create] }, "malformed", "/codeSeq"],
  ["a sequence past a bigint", { draftSeq: "9223372036854775808", edits: [create] }, "malformed", "/draftSeq"],
  ["an ID without a window", { requestId: "w41.n1", edits: [create] }, "malformed", "/requestId"],
  ["a window of another epoch", { restoreEpoch: "2", edits: [create] }, "malformed", "/requestId"],
  ["a name no task can have", { edits: [{ ...create, name: "a//b" }] }, "malformed", "/edits/0/name"],
  ["an unknown driver", { edits: [{ ...create, driver: "shell" }] }, "malformed", "/edits/0/driver"],
  [
    "a schema that is no text",
    { edits: [{ ...create, inputSchemaText: {} }] },
    "malformed",
    "/edits/0/inputSchemaText",
  ],
  [
    "a text that two edits give",
    {
      versions: [a],
      edits: [
        { op: "editTask", taskId: "a", limitsText: "{}" },
        { op: "editTask", taskId: "a", limitsText: "" },
      ],
    },
    "contradictory",
    "/edits/1",
  ],
  ["a mock with an input", withFixture({ inputText: "{}" }), "malformed", "/edits/0/fixtures/0"],
  ["a recorded answer without one", withFixture({ kind: "recorded" }), "malformed", "/edits/0/fixtures/0"],
  ["an answer of no kind", withFixture({ kind: undefined }), "malformed", "/edits/0/fixtures/0"],
  ["an answer both kept and chosen", withFixture({ retain: 0 }), "malformed", "/edits/0/fixtures/0"],
  ["an answer neither kept nor chosen", withFixture({ select: undefined }), "malformed", "/edits/0/fixtures/0"],
  ["an answer for a target of the client's", withFixture({ target: {} }), "malformed", "/edits/0/fixtures/0"],
  ["a permission beside an answer", withFixture({ live: true }), "malformed", "/edits/0/fixtures/0"],
  [
    "a negative index to keep",
    withFixture({ select: undefined, retain: -1 }),
    "malformed",
    "/edits/0/fixtures/0/retain",
  ],
  ["a name of 201 characters", withFixture({ select: "x".repeat(201) }), "malformed", "/edits/0/fixtures/0/select"],
  ["1,001 answers", { versions: [c], edits: [answers(Array(1001).fill(mock))] }, "malformed", "/edits/0/fixtures"],
  [
    "an edit of a case that says nothing",
    { versions: [c], edits: [{ op: "editCase", caseId: "c" }] },
    "malformed",
    "/edits/0",
  ],
  ["two lists of answers", { versions: [c], edits: [answers([mock]), answers([])] }, "contradictory", "/edits/1"],
  [
    "an empty text to replace",
    { versions: [a], edits: [{ ...replace, oldText: "" }] },
    "malformed",
    "/edits/0/oldText",
  ],
  ["a link both kept and chosen", withTool({ retain: "call" }), "malformed", "/edits/0/tools/0"],
  ["a link neither kept nor chosen", withTool({ select: undefined }), "malformed", "/edits/0/tools/0"],
  ["pins that are no object", withTool({ with: [1] }), "malformed", "/edits/0/tools/0/with"],
  ["half an expected contract", withTool({ expected: { input: {} } }), "malformed", "/edits/0/tools/0/expected"],
  ["the alias of an answer", withTool({ alias: "submit_response" }), "malformed", "/edits/0/tools/0/alias"],
  ["an alias twice", { edits: [{ ...create, tools: [tool, tool] }] }, "duplicate", "/edits/0/tools"],
  ["a member listed twice", { versions: [a], reads: [taskAt("a", "v2")], edits: [create] }, "duplicate", "/versions"],
  ["an edit without its version", { edits: [replace] }, "unlisted", "/edits/0"],
  [
    "a case for a task that was not read",
    { edits: [{ op: "createCase", taskId: "a", name: "one", inputText: "{}" }] },
    "unlisted",
    "/edits/0/taskId",
  ],
  ["an unconfirmed removal", { versions: [a], edits: [{ ...removal, confirm: false }] }, "unconfirmed", "/edits/0"],
  [
    "a removal that says nothing",
    { versions: [a], edits: [{ ...removal, confirm: undefined }] },
    "unconfirmed",
    "/edits/0",
  ],
  ["an edit of what is removed", { versions: [a], edits: [removal, replace] }, "contradictory", "/edits/1"],
  [
    "an edit of a case that is removed",
    { versions: [a, caseAt("c")], edits: [removal, { op: "editCase", caseId: "c", inputText: "" }] },
    "contradictory",
    "/edits/1",
  ],
  [
    "a source both given and replaced in",
    { versions: [a], edits: [replace, { op: "editTask", taskId: "a", source: "" }] },
    "contradictory",
    "/edits/1",
  ],
  [
    "anything beside a discarded draft",
    { edits: [create, { op: "discardDraft", draftId: "d", liveId: "l", confirm: true }] },
    "contradictory",
    "/edits/1",
  ],
])("refuses %s", async (_case, sent, reason, pointer) => {
  expect(await refusalOf(requestText(sent))).toMatchObject({ name: "SaveRefusal", code: "invalid", reason, pointer });
});

const pinned = (member: string, json: string) =>
  requestText(withTool({ [member]: "PIN" })).replace('"PIN"', () => json);

it.each([
  ["with", '{"id":12345678901234567890}'],
  ["with", '{"list":[{"id":-9007199254740992}]}'],
  ["with", '{"id":1e21}'],
  ["expected", '{"input":{},"output":{"maximum":9007199254740993}}'],
])("refuses a number in `%s` that would be saved as another: %s", async (member, json) => {
  expect(await refusalOf(pinned(member, json))).toMatchObject({
    reason: "inexact_number",
    pointer: `/edits/0/tools/0/${member}`,
    message: expect.stringContaining("Write it as a string") as string,
  });
});

it("takes the numbers in pins that are kept", async () => {
  const command = await accept(pinned("with", '{"most":9007199254740991,"least":-9007199254740991,"part":0.1}'));
  expect(command.request.edits).toMatchObject([
    { tools: [{ with: { most: 9007199254740991, least: -9007199254740991, part: 0.1 } }] },
  ]);
});

it("refuses a request for another installation than the one that was allowed", async () => {
  const refusal = await refusalOf(requestText({ edits: [create] }), { ...authority, installationId: "i2" });
  expect(refusal).toMatchObject({ reason: "installation" });
});

it.each([
  ["half a surrogate pair", requestText({ edits: [create] }).replace('"source":""', '"source":"\\ud800"'), "malformed"],
  ["a field twice", requestText({ edits: [create] }).replace('"op"', '"op":"createTask","op"'), "repeated_name"],
])("reads no request with %s", async (_case, body, reason) => {
  expect(await refusalOf(body)).toMatchObject({ name: "BodyRefusal", reason });
});

it("takes 1,000 answers of one case, and two edits of its other fields", async () => {
  const edits = [
    answers(Array(1000).fill(mock) as object[]),
    { op: "editCase", caseId: "c", expectedOutputText: null },
  ];
  expect((await accept(requestText({ versions: [c], edits }))).request.edits).toEqual(edits);
});
