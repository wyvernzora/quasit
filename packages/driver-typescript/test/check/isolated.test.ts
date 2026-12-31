import { expect, test, vi } from "vitest";

import { type CheckTask, checkTasks } from "@quasit/driver-typescript";

// A check starts a worker that loads the converter and the compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const taskOf = (source: string, isolated: boolean): CheckTask => ({
  source,
  input: { type: "object" },
  output: { type: "object" },
  tools: [],
  ...(isolated && { isolated }),
});

const declares = "declare global { interface Shared { a: number } }\nexport default () => ({});\n";
const uses = "export default () => { const one: Shared = { a: 1 }; return { one }; };\n";

async function codesOf(...tasks: readonly CheckTask[]) {
  const checked = await checkTasks(tasks, new AbortController().signal);
  return checked.map(({ problems }) => problems.map(({ code }) => code));
}

test.each([
  ["what is declared for all", declares, uses, "TS2304"],
  [
    "the types of another",
    "export default () => ({});\n",
    'import type { Output } from "../1/types.js";\nexport default (): Output => ({});\n',
    "TS2307",
  ],
  [
    "the types of another, in a type",
    "export default () => ({});\n",
    'export default (): import("../1/types.js").Output => ({});\n',
    "TS2307",
  ],
  [
    "a file that is referenced",
    "export default () => ({});\n",
    '/// <reference path="../1/types.d.ts" />\nexport default () => ({});\n',
    "TS6053",
  ],
])("an isolated task does not see %s", async (_name, one, other, code) => {
  expect(await codesOf(taskOf(other, false), taskOf(one, false))).toEqual([[], []]);
  expect(await codesOf(taskOf(other, true), taskOf(one, true))).toEqual([[code], []]);
});

test("a problem in none of a task's files is told of an isolated one", async () => {
  const source = "declare global { interface Array<T, U> { a: [T, U] } }\nexport default () => ({});\n";
  const [problems = []] = await codesOf(taskOf(source, true));
  expect(problems.length).toBeGreaterThan(0);
});
