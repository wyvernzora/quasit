import { expect, it } from "vitest";

import type { TaskText } from "../../../src/saved/commands/request.js";
import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { decodeCase, decodeTask } from "../../../src/saved/save/authored.js";
import { taskFormats } from "../../../src/server/drivers.js";
import {
  coherentRead,
  saveBesideUnrelatedError,
  saveBreakingCaller,
  selectedCase,
} from "../../support/saved/examples.js";
import { observe, prepared, taskAt } from "../../support/saved/saving.js";
import { stored } from "../../support/saved/stored-task.js";

interface Task extends TaskText {
  readonly taskId: string;
  readonly versionId: string;
  readonly name: string;
}

/** What a read gives of a task beside the IDs. */
const writtenOf = (task: Task) => ({
  name: task.name,
  driver: task.driver,
  source: task.source,
  options: task.options,
  description: task.description,
  inputSchemaText: task.inputSchemaText,
  outputSchemaText: task.outputSchemaText,
  limitsText: task.limitsText,
});

const observedOf = (tasks: readonly Task[]) =>
  observe({
    tasks: tasks.map(task => ({
      ...{ id: task.taskId, version: task.versionId, name: task.name, source: task.source, options: task.options },
      contract: {
        description: task.description,
        inputSchemaText: task.inputSchemaText,
        outputSchemaText: task.outputSchemaText,
        limitsText: task.limitsText,
      },
    })),
  });

it("reads back each field of a task and a case as the example wrote it", async () => {
  const { given, request, expected } = saveBesideUnrelatedError;
  const { edits, absentNames } = request;
  const { newTasks, newCases, diagnostics } = await prepared({ edits, absentNames }, observedOf(given.tasks));
  expect(newTasks.map(({ authored }) => decodeTask(authored))).toEqual([
    { ...writtenOf(expected.result.tasks[0]), tools: [] },
  ]);
  const { name, inputText, expectedOutputText, fixtures } = expected.result.cases[0];
  expect(newCases.map(({ authored }) => decodeCase(authored))).toEqual([
    { taskId: newTasks[0]?.member.id, name, inputText, expectedOutputText, fixtures },
  ]);
  expect(diagnostics).toEqual([]);
});

it("changes only the source and the output schema of the task whose caller breaks", async () => {
  const { given, request, expected } = saveBreakingCaller;
  const sent = { versions: [taskAt("t1", "tv1")], reads: [taskAt("t2", "tv2")], edits: request.edits };
  const { newTasks, diagnostics } = await prepared(sent as never, observedOf(given.tasks));
  const [saved] = expected.result.tasks;
  expect(newTasks.map(({ authored }) => decodeTask(authored))).toEqual([{ ...writtenOf(saved), tools: [] }]);
  expect(saved.outputSchemaText).not.toBe(coherentRead.expected.tasks[0].outputSchemaText);
  expect(diagnostics).toEqual([]);
});

it.each(
  [...saveBreakingCaller.given.tasks, ...selectedCase.given.tasks].map((task): [string, Task] => [
    task.versionId,
    task,
  ]),
)("prepares %s with the contract that it says", (_version, task) => {
  const outcome = prepareTask(stored(writtenOf(task)), taskFormats, preparationLimits);
  expect(outcome.state).toBe("prepared");
});
