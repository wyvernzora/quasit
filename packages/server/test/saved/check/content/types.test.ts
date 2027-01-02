import { expect, it, vi } from "vitest";

import type { Json, JsonObject } from "@quasit/core";

import { maxMessage } from "../../../../src/saved/prepare/diagnostic.js";
import type { LinkedBinding } from "../../../../src/saved/link/target.js";
import { check, verdicts } from "../../../support/saved/reports.js";
import { objectOf, taskCall } from "../../../support/saved/selections.js";

// Each check starts a compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const counting = objectOf({ count: "number" });

/** What is found of a task that gives a count, whose code is this. */
async function findingsOf(source: string, tools: readonly LinkedBinding[] = []) {
  const called = { input: { ...counting, properties: { count: { enum: ["one", "two"] } } } };
  const report = await check({ tasks: { a: { source, output: counting, tools }, b: called } });
  return report.tasks[0]?.findings;
}

const calling = (input: string) => `import type { Context } from "./types.js";
export default async (input: object, { tools }: Context) => {
  await tools.callee(${input});
  return { count: 1 };
};
`;

it("a finding has the whole message of the compiler, with what the schemas of a called task take", async () => {
  expect(await findingsOf('export default () => ({ count: "one" });\n')).toEqual([
    {
      ...{ code: "TS2322", field: "source", line: 1, column: 1 },
      message: [
        "Type '() => { count: string; }' is not assignable to type '(input: Input, context: Context) => Output | Promise<Output>'.",
        "  Type '{ count: string; }' is not assignable to type 'Output | Promise<Output>'.",
        "    Type '{ count: string; }' is not assignable to type 'Output'.",
        "      Types of property 'count' are incompatible.",
        "        Type 'string' is not assignable to type 'number'.",
      ].join("\n"),
    },
  ]);
  const [found] = (await findingsOf(calling('{ count: "three" }'), [taskCall("b")])) ?? [];
  expect(found?.message).toBe(`Type '"three"' is not assignable to type '"one" | "two"'.`);
});

it("a message that is longer than a finding may have ends with an ellipsis", async () => {
  const name = "n".repeat(maxMessage);
  const source = `export default () => ({ count: ${name} });\n`;
  const message = ("Cannot find name '" + name).slice(0, maxMessage - 1) + "…";
  expect(await findingsOf(source)).toMatchObject([{ code: "TS2304", message }]);
  const duplicate = `const ${name} = 1; const ${name} = 2;\n`;
  expect(await findingsOf(duplicate)).toMatchObject([
    { code: "invalid_module", message: ("Identifier '" + name).slice(0, maxMessage - 1) + "…" },
  ]);
});

/** A text that no line has room for beside another, inside so many lists. */
const nested = JSON.parse("[".repeat(50) + JSON.stringify("x".repeat(80)) + "]".repeat(50)) as Json[];
/** Short enough for a schema, while its type has two lines for each list, which are indented by as many. */
const deep: JsonObject = {
  type: "object",
  properties: Object.fromEntries(Array.from({ length: 140 }, (_, index) => ["p" + String(index), { const: nested }])),
};

it("schemas that cannot be turned into types are a finding of the task, and of whoever calls it", async () => {
  const tasks = { a: { tools: [taskCall("b")] }, b: { input: deep } };
  const report = await check({ tasks });
  expect(verdicts(report)).toEqual({ a: "invalid untyped_tool", b: "invalid untyped" });
  expect(report.tasks[0]?.findings).toMatchObject([{ field: "tools", alias: "callee" }]);
});
