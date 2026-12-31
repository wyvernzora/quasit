import { expect, it, vi } from "vitest";

import { isSound } from "../../../../src/saved/check/result.js";
import { check, verdicts } from "../../../support/saved/reports.js";
import { id } from "../../../support/saved/saving.js";
import { type GivenSelection, interfaceOf, objectOf, taskCall, toolCall } from "../../../support/saved/selections.js";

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
  ["an unused connection without a name", { tasks: { a: {} }, connections: [connection("")] }, "connection_name"],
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

it("a schema with an ID that others could refer to is refused, as a run refuses it", async () => {
  const schema = { $id: "https://example.test/same", type: "object" };
  const tools = [{ tool: "one", ...interfaceOf({ type: "object" }, schema), schemaTier: "foreign" as const }];
  const connections = [{ ...connection("m"), basis: "listed" as const, tools }];
  const tasks = { a: { tools: [toolCall("c1", "one")] }, b: { tools: [toolCall("c1", "one")] } };
  expect(verdicts(await check({ tasks, connections }))).toEqual({
    a: "invalid unsupported_interface",
    b: "invalid unsupported_interface",
  });
});

it("what one task declares is not seen by another, whose verdict does not depend on it", async () => {
  const a = { source: "declare global { interface Shared { a: number } }\nexport default () => ({});\n" };
  const b = { source: "export default () => { const one: Shared = { a: 1 }; return { one }; };\n" };
  expect(verdicts(await check({ tasks: { a, b } }))).toEqual({ a: "valid", b: "invalid TS2304" });
  const c = { source: 'import type { Output } from "../1/types.js";\nexport default (): Output => ({});\n' };
  expect(verdicts(await check({ tasks: { c, d: {} } }))).toEqual({ c: "invalid TS2307", d: "valid" });
});

it("a caller goes by the present name of what it calls", async () => {
  const report = await check({ tasks: { a: { tools: [taskCall("renamed")] }, renamed: {} } });
  expect(verdicts(report)).toEqual({ a: "valid", renamed: "valid" });
});
