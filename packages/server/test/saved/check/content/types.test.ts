import { expect, it, vi } from "vitest";

import type { Json, JsonObject } from "@quasit/core";

import { check, verdicts } from "../../../support/saved/reports.js";
import { objectOf, taskCall } from "../../../support/saved/selections.js";

// Each check starts a compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const returning = (type: string) => `const given = {} as ${type};
export default () => ({ count: given });
`;

it.each<[string, string, string]>([
  ["a value of another type", returning('{ SECRET: "SECRET" }'), "TS2322"],
  ["a module whose name has a line break", returning(String.raw`import("SECRET\nabc").B`), "TS2307"],
  ["a type of a text with a line break", returning("`SECRET\n${string}`"), "TS2322"],
  [
    "a value without members that are listed",
    "interface Own { SECRET1: 1; SECRET2: 1 }\nexport const own: Own = {};\nexport default () => ({ count: 1 });\n",
    "TS2739",
  ],
  [
    "a class without members that are listed",
    `abstract class Own { abstract SECRET1: 1; abstract SECRET2: 1 }
export const own = class extends Own {};
export default () => ({ count: 1 });
`,
    "TS2656",
  ],
  [
    "a shift that another one equals",
    "const SECRET = 1;\nexport enum Own { A = SECRET << 33 }\nexport default () => ({ count: 1 });\n",
    "TS6807",
  ],
])("a finding quotes nothing of what was written: %s", async (_name, source, code) => {
  const report = await check({ tasks: { a: { source, output: objectOf({ count: "number" }) } } });
  expect(report.tasks[0]?.findings.map(finding => finding.code)).toContain(code);
  expect(JSON.stringify(report)).not.toContain("SECRET");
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
