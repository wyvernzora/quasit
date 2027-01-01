import { expect, it, vi } from "vitest";

import { isSound } from "../../../../src/saved/check/result.js";
import { check, verdicts } from "../../../support/saved/reports.js";
import { id } from "../../../support/saved/saving.js";
import { type GivenSelection, interfaceOf, objectOf } from "../../../support/saved/selections.js";

// Each check starts a compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const connection = (name: string) => ({ id: id("c1"), name, basis: null, tools: [] });
const testOf = (root: string) => ({ kind: "test", root: id(root) }) as const;

it.each<[string, GivenSelection, string]>([
  [
    "a slash in the name of an unused connection",
    { tasks: { a: {} }, connections: [connection("m/n")] },
    "connection_name",
  ],
  [
    "a task inside an unused connection",
    { tasks: { a: {}, "m/n": {} }, connections: [connection("m")] },
    "ambiguous_names",
  ],
])("a review refuses %s, and a test that does not use it does not", async (_name, given, code) => {
  const report = await check(given);
  expect(report.workspace.findings.map(finding => finding.code)).toEqual([code]);
  expect(isSound(report)).toBe(false);
  expect(isSound(await check({ ...given, scope: testOf("a") }))).toBe(true);
});

/** A schema that has its member from a definition, whose name and title others have too. */
const named = (type: string) => ({
  ...objectOf({ value: type }),
  title: "Same",
  properties: { value: { $ref: "#/$defs/Same" } },
  $defs: { Same: { title: "Same", type } },
});
const own = named("number");
const other = named("string");

it("schemas with the same names in them are each their own, in one check and in the next", async () => {
  const foreign = (schema: typeof own, tool: string) => ({ tool, ...interfaceOf({ type: "object" }, schema) });
  const reads = (tool: string, type: string) => ({
    source: `import type { Context } from "./types.js";
export default async (_: object, { tools }: Context) => {
  const { value }: { value: ${type} } = await tools.callee({});
  return { given: value === undefined };
};
`,
    tools: [{ alias: "callee", link: { spelling: "", target: { kind: "connection", id: id("c1"), tool } } }] as const,
  });
  const job = (first: typeof own, second: typeof own) => ({
    tasks: { a: reads("one", "number"), b: reads("two", "string") },
    connections: [
      {
        ...connection("m"),
        basis: "listed" as const,
        tools: [foreign(first, "one"), foreign(second, "two")].map(tool => ({
          ...tool,
          schemaTier: "foreign" as const,
        })),
      },
    ],
  });
  expect(verdicts(await check(job(own, other)))).toEqual({ a: "valid", b: "valid" });
  expect(verdicts(await check(job(other, own)))).toEqual({ a: "invalid TS2322", b: "invalid TS2322" });
  expect(verdicts(await check(job(own, other)))).toEqual({ a: "valid", b: "valid" });
});

it("what one task declares is not seen by another, whose verdict does not depend on it", async () => {
  const a = { source: "declare global { interface Shared { a: number } }\nexport default () => ({});\n" };
  const b = { source: "export default () => { const one: Shared = { a: 1 }; return { one }; };\n" };
  expect(verdicts(await check({ tasks: { a, b } }))).toEqual({ a: "valid", b: "invalid TS2304" });
  const c = { source: 'import type { Output } from "../1/types.js";\nexport default (): Output => ({});\n' };
  expect(verdicts(await check({ tasks: { c, d: {} } }))).toEqual({ c: "invalid TS2307", d: "valid" });
});
