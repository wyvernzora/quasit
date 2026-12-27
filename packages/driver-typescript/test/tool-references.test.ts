import { expect, test, vi } from "vitest";

import { checkTasks, type CheckTask } from "@quasit/driver-typescript";

// A check starts a worker that loads the converter and the compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const empty = { type: "object", properties: {}, additionalProperties: false };
const header = 'import type { Input, Output, Context } from "./types.js";\n';

/** A task of `lines` after the import of its types, bound to a tool of each alias that takes and returns `{}`. */
const task = (lines: readonly string[], aliases = ["list", "show", "route-ticket"]): CheckTask => ({
  source: header + lines.join("\n") + "\n",
  input: empty,
  output: empty,
  tools: aliases.map(alias => ({ alias, description: "", input: empty, output: empty })),
});

/** Check `tasks` in one program, answering each one's references and the codes of its problems. */
async function check(...tasks: CheckTask[]) {
  const checked = await checkTasks(tasks, new AbortController().signal);
  return checked.map(({ references, problems }) => ({ references, codes: problems.map(({ code }) => code) }));
}

/** A reference to `alias` at `line` and `column` of the task's file, which counts its import as line 1. */
const at = (alias: string, line: number, column: number) => ({ alias, line, column });

test("a property access or an element access by a literal names a tool, wrapped or not, whatever its name", async () => {
  const [found] = await check(
    task([
      "export default async (_: Input, context: Context): Promise<Output> => {",
      "  const t = context.tools;",
      '  await t.list({}); await t?.show({}); await context["tools"]["route-ticket"]({});',
      "  await (t).list({}); await t!.show({}); await t[`list`]({});",
      "  return {};",
      "};",
    ]),
  );
  const references = [at("list", 4, 11), at("show", 4, 30), at("route-ticket", 4, 63)];
  references.push(at("list", 5, 13), at("show", 5, 32), at("list", 5, 50));
  expect(found).toEqual({ references, codes: [] });
});

test("a destructuring with literal names refers to each name, in a declaration and in a parameter", async () => {
  const [found] = await check(
    task([
      'const pick = async ({ show }: Context["tools"]) => show({});',
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const { "route-ticket": route, list } = tools;',
      "  return (await pick(tools), await list({}), route({}));",
      "};",
    ]),
  );
  expect(found).toEqual({ references: [at("show", 2, 23), at("route-ticket", 4, 11), at("list", 4, 34)], codes: [] });
});

test("the context's tools destructured in the default export's parameter are followed, nested or not", async () => {
  const [plain, nested] = await check(
    task(["export default (_: Input, { tools }: Context): Promise<Output> => tools.show({});"]),
    task(["export default (_: Input, { tools: { show } }: Context): Promise<Output> => show({});"]),
  );
  expect(plain).toEqual({ references: [at("show", 2, 73)], codes: [] });
  expect(nested).toEqual({ references: [at("show", 2, 38)], codes: [] });
});

test("the tools passed to a helper of the task, or held by a variable, are followed into it", async () => {
  const [found] = await check(
    task([
      'async function review(x: number, tools: Context["tools"]) {',
      "  return x ? tools.show({}) : {};",
      "}",
      'const forward = (t: Context["tools"]) => t["route-ticket"]({});',
      "export default async (_: Input, context: Context): Promise<Output> => {",
      "  const held = context.tools;",
      "  const again: Context['tools'] = held;",
      "  return (await review(1, again), await forward(held), again.list({}));",
      "};",
    ]),
  );
  expect(found).toEqual({ references: [at("show", 3, 20), at("route-ticket", 5, 44), at("list", 9, 62)], codes: [] });
});

test("a task with a type error or a syntax error still reports its references", async () => {
  const [typed, parsed] = await check(
    task([
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const n: number = "x";',
      "  return n ? tools.list({}) : {};",
      "};",
    ]),
    task([
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      "  return tools.list({}) +;",
      "};",
    ]),
  );
  expect(typed).toEqual({ references: [at("list", 4, 20)], codes: ["TS2322"] });
  expect(parsed).toEqual({ references: [at("list", 3, 16)], codes: ["TS1109"] });
});

test("each task of one program has its own tools type, even when their bindings are the same", async () => {
  const uses = (alias: string) =>
    task([
      "export const all = (tools: Context['tools']) => tools;",
      `export default (_: Input, { tools }: Context): Promise<Output> => tools.${alias}({});`,
    ]);
  const found = await check(uses("list"), uses("show"), uses("list"));
  expect(found.map(({ references }) => references)).toEqual([
    [at("list", 3, 73)],
    [at("show", 3, 73)],
    [at("list", 3, 73)],
  ]);
});

test("an element access by a value names no tool, even a value named like one", async () => {
  const [found] = await check(
    task([
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const list = "show";',
      "  return tools[list]({});",
      "};",
    ]),
  );
  expect(found?.references).toEqual([]);
});
