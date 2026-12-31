import { expect, it } from "vitest";

import type { SaveCommand } from "../../../src/saved/commands/accept.js";
import type { Edit } from "../../../src/saved/commands/request.js";
import { decodeTask } from "../../../src/saved/save/authored.js";
import { prepareSave } from "../../../src/saved/save/prepare.js";
import { accept, caseAt, id, observe, prepare, prepared, requestText, taskAt } from "../../support/saved/saving.js";

const bound = 1_048_576;
const replace = (oldText: string, newText: string) => ({ op: "replace", taskId: id("a"), oldText, newText }) as const;
const tooLong = (edit: number, field: string) => ({
  state: "conflict",
  requestId: expect.any(String) as string,
  failed: { precondition: "textBytes", edit, field },
});

/** A source that is a mark and then so many bytes, in characters of two bytes. */
const ofBytes = (bytes: number) => "#" + "é".repeat((bytes - 1) / 2);

it("lets a replacement end at the bound, and answers one past it with nothing of the edits before it", async () => {
  const observed = observe({ tasks: [{ id: "a", name: "one", source: ofBytes(bound - 1) }] });
  const versions = [taskAt("a")];
  const { newTasks } = await prepared({ versions, edits: [replace("#", "##")] }, observed);
  expect(newTasks.map(({ authored }) => Buffer.byteLength(decodeTask(authored).source))).toEqual([bound]);

  // The last edit would bring it back within the bound, and is not reached.
  const edits = [replace("#", "##"), replace("##", "###"), replace("###", "#")];
  expect(await prepare({ versions, edits }, observed)).toEqual(tooLong(1, "source"));
});

it("lets a source that is larger already be edited only to within the bound", async () => {
  const observed = observe({ tasks: [{ id: "a", name: "one", source: ofBytes(bound + 1) }] });
  const versions = [taskAt("a")];
  expect(await prepare({ versions, edits: [{ op: "renameTask", taskId: "a", name: "two" }] }, observed)).toEqual(
    tooLong(0, "source"),
  );
  const { newTasks } = await prepared({ versions, edits: [replace("#", "")] }, observed);
  expect(newTasks).toHaveLength(1);
});

const long = "a".repeat(bound + 1);

it.each<[string, Edit, string]>([
  ["createTask", { op: "createTask", name: "two", source: long }, "source"],
  ["editTask", { op: "editTask", taskId: id("a"), options: long }, "options"],
  ["editTask", { op: "editTask", taskId: id("a"), inputSchemaText: long }, "inputSchemaText"],
  ["editTask", { op: "editTask", taskId: id("a"), outputSchemaText: long }, "outputSchemaText"],
  ["createCase", { op: "createCase", taskId: id("a"), name: "y", inputText: long }, "inputText"],
  ["editCase", { op: "editCase", caseId: "c", expectedOutputText: long }, "expectedOutputText"],
  ["editCase", { op: "editCase", caseId: "c", inputText: long }, "inputText"],
])("holds the text of `%s` to the bound, whatever a body may hold", async (_op, edit, field) => {
  const command = await accept(
    requestText({ versions: [taskAt("a"), caseAt("c")], edits: [{ op: "createTask", name: "x", source: "" }] }),
  );
  const observed = observe({ tasks: [{ id: "a", name: "one" }], cases: [{ id: "c", taskId: "a", name: "x" }] });
  const larger: SaveCommand = { ...command, request: { ...command.request, edits: [edit] } };
  expect(prepareSave(larger, observed)).toEqual(tooLong(0, field));
});

it.each(["description", "limitsText"] as const)("holds `%s` to 64 KiB, at the exact byte", async field => {
  const observed = observe({ tasks: [{ id: "a", name: "one" }] });
  const edits = (text: string) => [{ op: "editTask", taskId: "a", [field]: text }] as never;
  const text = "é".repeat(32_768);
  const { newTasks } = await prepared({ versions: [taskAt("a")], edits: edits(text) }, observed);
  expect(newTasks.map(({ authored }) => decodeTask(authored)[field])).toEqual([text]);
  expect(await prepare({ versions: [taskAt("a")], edits: edits(text + "x") }, observed)).toEqual(tooLong(0, field));
});

it("holds the texts of a case together to the bound, also those that an edit leaves", async () => {
  const link = { spelling: "one", target: { kind: "task", id: id("a") } } as const;
  const fixtures = [
    { kind: "recorded", link, inputText: "x".repeat(100), outputText: "x".repeat(200) },
    { kind: "mock", link, outputText: "é".repeat(50) },
  ] as const;
  const one = { id: "c", taskId: "a", name: "x", inputText: "{}", expectedOutputText: "x".repeat(300), fixtures };
  const observed = observe({ tasks: [{ id: "a", name: "one" }], cases: [one] });
  const edits = (bytes: number) => [{ op: "editCase", caseId: "c", inputText: "x".repeat(bytes) }] as const;
  const versions = [caseAt("c")];
  expect((await prepared({ versions, edits: edits(bound - 700) }, observed)).newCases).toHaveLength(1);
  expect(await prepare({ versions, edits: edits(bound - 699) }, observed)).toEqual(tooLong(0, "fixtures"));
  expect(await prepare({ versions, edits: edits(bound - 299) }, observed)).toEqual(tooLong(0, "expectedOutputText"));
});
