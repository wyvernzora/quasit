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

test("a type alone refers to no tool and is no use of the tools", async () => {
  const [found] = await check(
    task([
      'type Shown = Awaited<ReturnType<Context["tools"]["show"]>>;',
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      "  const listed: typeof tools.list | undefined = undefined;",
      "  const all: typeof tools | undefined = undefined;",
      "  const shown: Shown | undefined = undefined;",
      "  return listed ?? all ?? shown ?? {};",
      "};",
    ]),
  );
  expect(found).toEqual({ references: [], codes: [] });
});

test("a cast to the same type, a parameter's default, a function's own this and a call where it is written keep it followed", async () => {
  const [found] = await check(
    task([
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const cast = tools as Context["tools"];',
      '  const call = (t: Context["tools"] = cast) => t.show({});',
      '  return (await call(), await bound(cast), ((t: Context["tools"]) => t.list({}))(cast));',
      "};",
      'function bound(this: void, t: Context["tools"]) { return t.show({}); }',
    ]),
  );
  const references = [at("show", 4, 50), at("list", 5, 72), at("show", 7, 60)];
  expect(found).toEqual({ references, codes: [] });
});

test("the context held by a variable or passed to a helper whose parameter is Context stays followed", async () => {
  const [found] = await check(
    task([
      "const helper = (c: Context) => c.tools.list({});",
      "export default async (_: Input, context: Context): Promise<Output> => {",
      "  const held: Context = context;",
      '  return (await helper(held), held["tools"].show({}));',
      "};",
    ]),
  );
  expect(found).toEqual({ references: [at("list", 2, 40), at("show", 5, 45)], codes: [] });
});

test("what runs in a class is read, and an interface, which never runs, names nothing", async () => {
  const lines = [
    "export default async (_: Input, c: Context): Promise<Output> => {",
    "  class C extends (c.tools.list({}), class {}) {}",
    "  interface Shape { [c.tools.show]: unknown }",
    '  class D implements Pick<typeof c.tools, "show"> { show = c.tools.show; static { void c.tools["route-ticket"]; } }',
    "  return (void [C, {} as Shape, D], {});",
    "};",
  ];
  const [found] = await check(task(lines));
  const where = (alias: string, line: number, needle: string) =>
    at(alias, line + 2, (lines[line] ?? "").indexOf(needle) + 1);
  const references = [where("list", 1, "list"), where("show", 3, "show;"), where("route-ticket", 3, '"route')];
  expect(found).toEqual({ references, codes: ["TS2464"] });
});

/** The positions of the problems `untraceable` of one task. */
async function untraceable(lines: readonly string[], aliases?: string[]) {
  const checked = await checkTasks([task(lines, aliases)], new AbortController().signal);
  return (checked[0]?.problems ?? [])
    .filter(({ code }) => code === "untraceable")
    .map(({ line, column }) => [line, column]);
}

const helpers = [
  'function overloaded(t: Context["tools"]): void;',
  "function overloaded(t: unknown) { return t; }",
  'function spread(...t: Context["tools"][]) { return t; }',
  'function third(a: number, t: Context["tools"], x: unknown) { return [a, t.list, x]; }',
];

test.each([
  ['const k = "list" as string; void tools[k];', ["tools[k]"]],
  ['const k = "list" as "list" | "show"; void tools[k];', ["tools[k]"]],
  ['const k: keyof typeof tools = "list"; void tools[k];', ["tools[k]"]],
  ["const { list, ...rest } = tools; void list;", ["...rest"]],
  ['const { ["list"]: listed } = tools; void listed;', ['["list"]']],
  ["void { ...tools };", ["tools"]],
  ["void { all: tools };", ["tools"]],
  ["void { tools };", ["tools"]],
  ["void [tools];", ["tools"]],
  ["const get = function () { return tools; };", ["tools"]],
  ["const get = () => tools;", ["tools"]],
  ["void (tools as unknown);", ["tools"]],
  ["const kept = tools satisfies object; void kept.list;", ["tools"]],
  ["Object.keys(tools);", ["tools"]],
  ["Object.keys(tools satisfies object);", ["tools"]],
  ["Object.keys((tools));", ["(tools)"]],
  ["Object.keys((tools)!);", ["(tools)!"]],
  ["Object.keys(true ? tools : tools);", ["true", "tools :", "tools)"]],
  ["Object.keys(await tools);", ["await", "tools)"]],
  ['Object.keys(tools as Context["tools"]);', ["tools"]],
  ['Object.keys(tools satisfies Context["tools"]);', ["tools"]],
  ['const Make = class {} as unknown as new () => Context["tools"]; Object.keys(new Make());', ["new Make"]],
  ["Object.keys(undefined ?? tools);", ["undefined", "tools)"]],
  ["Object.keys(false || tools);", ["false", "tools)"]],
  ["Object.keys(true && tools);", ["true", "tools)"]],
  ["0, tools;", ["0", "tools;"]],
  ['let held: Context["tools"] | undefined; Object.keys(held ??= tools);', ["held ??=", "tools)"]],
  ["const other = tools; Object.keys(tools ?? other);", ["tools ??", "other)"]],
  ["tools.valueOf();", ["tools"]],
  ["JSON.stringify(context);", ["context)"]],
  ["context.valueOf();", ["context"]],
  ["const held: unknown = tools;", ["tools"]],
  ["let held: unknown; held = tools;", ["held = tools", "tools;"]],
  ["const same = <T,>(x: T) => x; void same(tools);", ["same(tools)", "tools)"]],
  ['let f = (t: Context["tools"]) => t.list({}); void f(tools);', ["tools)"]],
  ['const o = { m: (t: Context["tools"]) => t.list({}) }; void o.m(tools);', ["tools)"]],
  ["class C extends (Object.keys(tools), class {}) {}", ["tools"]],
  ["const g = (Object.keys(tools), <T,>(x: T) => x)<string>; void g;", ["tools"]],
  ["overloaded(tools);", ["tools"]],
  ['const typed: (t: Context["tools"]) => unknown = (t: any) => Object.keys(t); typed(tools);', ["tools)"]],
  ["spread(tools);", ["tools)"]],
  ["third(...([1, 2] as [number, number]), tools);", ["tools)"]],
  ["const take = (c: { tools: unknown }) => c; take(context);", ["context)"]],
  ["const { tools: other = {} as any } = context; void other;", ["tools: other"]],
])("%s is refused at each use that could hide a tool", async (line, needles) => {
  const lines = [
    "export default async (_: Input, context: Context): Promise<Output> => {",
    "  const { tools } = context;",
    "  " + line,
    "  return {};",
    "};",
    ...helpers,
  ];
  const columns = needles.map(needle => [4, line.indexOf(needle) + 3]);
  expect(await untraceable(lines)).toEqual(columns);
});

test.each([
  "export default async (_: Input, context: any): Promise<Output> => context.tools.list({});",
  "export default async (_: Input, { tools }: { tools: any }): Promise<Output> => tools.list({});",
  "export default async (...args: [Input, Context]): Promise<Output> => args[1].tools.list({});",
  "export default async <C,>(_: Input, context: C): Promise<Output> => (context, {});",
  "const run = (_: Input, context?: Context): Output => (context, {});\nexport default run;",
])("a default export whose second parameter is not exactly Context is refused at the export: %s", async source => {
  expect(await untraceable([source])).toEqual([[source.startsWith("const") ? 3 : 2, 1]]);
});

test.each([
  "export default async (_: Input): Promise<Output> => ({});",
  "const run = (_: Input, { tools }: Context): Promise<Output> => tools.list({});\nexport { run as default };",
])("a default export without a second parameter or one typed Context is not refused: %s", async source => {
  expect(await untraceable([source])).toEqual([]);
});

test("a task with no binding has nothing to hide, and an empty object type is not its tools", async () => {
  const lines = [
    "export default (_: Input, context: Context): Output => {",
    "  const none: {} = context.tools;",
    "  return JSON.parse(JSON.stringify([none, context]));",
    "};",
  ];
  expect(await untraceable(lines, [])).toEqual([]);
});

test("a task with a syntax error still reports what it refuses", async () => {
  const lines = ["export default (_: Input, { tools }: Context): Output => {", "  Object.keys(tools) +;", "};"];
  expect(await untraceable(lines)).toEqual([[3, 15]]);
});

const leaks = ["const leak = (x: unknown) => x;", 'const name = "list" as string;'];
const ownMessage = "The default export's second parameter is typed `Context`";
const elsewhere = "The default export is a function written in this file";

test.each([
  [
    [
      "export default function f(_: Input, c: Context): Promise<Output>;",
      "export default async function f(_: Input, c: any) { leak(Object.keys(c.tools)); return c.tools[name]({}); }",
    ],
    2,
    ownMessage,
  ],
  [
    [
      "export default (async (_: Input, c: any) => { leak(c.tools); return {}; }) as",
      "  (i: Input, c: Context) => Promise<Output>;",
    ],
    2,
    ownMessage,
  ],
  [
    [
      "const impl = async (_: Input, c: any) => { leak(Object.keys(c.tools)); return {}; };",
      "const run: (i: Input, c: Context) => Promise<Output> = impl;",
      "export default run;",
    ],
    4,
    ownMessage,
  ],
  [
    [
      "const R = { run: async (_: Input, c: any) => { leak(c.tools); return {}; } };",
      "export default R.run as (i: Input, c: Context) => Promise<Output>;",
    ],
    3,
    elsewhere,
  ],
  [
    ["const R = { run: async (_: Input, c: Context): Promise<Output> => c.tools.list({}) };", "export default R.run;"],
    3,
    elsewhere,
  ],
  [
    ["let run = async (_: Input, c: Context): Promise<Output> => c.tools.list({});", "export default run;"],
    3,
    elsewhere,
  ],
])("the function that runs is the one held to Context, and refused at the export: %j", async (lines, line, message) => {
  const [checked] = await checkTasks([task([...lines, ...leaks])], new AbortController().signal);
  const refused = { file: "task.ts", line, column: 1, code: "untraceable" };
  expect(checked?.problems).toEqual([{ ...refused, message: expect.stringContaining(message) as unknown }]);
});

test.each([
  [
    "export default function f(_: Input, c: Context): Promise<Output>;",
    "export default async function f(_: Input, c: Context) { return c.tools.list({}); }",
  ],
  ["export default (async (_: Input, c: Context) => c.tools.list({})) as (i: Input, c: Context) => Promise<Output>;"],
  [
    "const impl = async (_: Input, c: Context) => c.tools.list({});",
    "const run: (i: Input, c: Context) => Promise<Output> = impl;",
    "export default run;",
  ],
  ["const run: (i: Input, c: Context) => Promise<Output> = async (_, c) => c.tools.list({});", "export default run;"],
  [
    "const run = async (_: Input, c: Context): Promise<Output> => c.tools.list({});",
    "export default run satisfies (i: Input, c: Context) => Promise<Output>;",
  ],
])("a default export that reaches a function of this file typed Context is followed: %j", async (...lines) => {
  const line = lines.findIndex(each => each.includes("list("));
  const [found] = await check(task(lines));
  expect(found).toEqual({ references: [at("list", line + 2, (lines[line] ?? "").indexOf("list(") + 1)], codes: [] });
});

test("a default export reached through 15,000 names is followed", async () => {
  const names = Array.from(
    { length: 15_000 },
    (_, index) => `const a${String(index + 1)}: typeof a0 = a${String(index)};`,
  );
  const first = "const a0 = async (_: Input, c: Context): Promise<Output> => c.tools.list({});";
  const [found] = await check(task([first, ...names, "export default a15000;"]));
  expect(found).toEqual({ references: [at("list", 2, first.indexOf("list(") + 1)], codes: [] });
});

test("a place that hides both the context and its tools says each", async () => {
  const source = "export default (_: Input, c: Context): Output => (Object.keys(c && c.tools), {});";
  const [checked] = await checkTasks([task([source])], new AbortController().signal);
  const place = { file: "task.ts", line: 2, column: source.indexOf("c && c.tools") + 1, code: "untraceable" };
  const messages = ["`tools` is used only", "The context is used only"].map(
    part => expect.stringContaining(part) as unknown,
  );
  const there = checked?.problems.filter(({ column }) => column === place.column);
  expect(there).toEqual(messages.map(message => ({ ...place, message })));
});

test.each([
  ["a sum of 3,000 terms", ["  void (" + Array.from({ length: 3000 }, (_, index) => index).join(" + ") + ");"], 0],
  ["an array literal nested 400 deep", ["  void " + "[".repeat(400) + "]".repeat(400) + ";"], 0],
  ["20,000 lines that each name a tool", Array<string>(20_000).fill("  await tools.list({});"), 20_000],
])("%s is read well within the check's deadline", async (_, body, count) => {
  const lines = [
    "export default async (_: Input, { tools }: Context): Promise<Output> => {",
    ...body,
    "  return {};",
    "};",
  ];
  const [checked] = await checkTasks([task(lines)], new AbortController().signal, { timeoutMs: 30_000, memoryMb: 512 });
  expect(checked?.problems).toEqual([]);
  expect(checked?.references).toHaveLength(count);
});

test.each([
  ["export default async function (_: Input, c: Context) { const all = arguments; return all[1].tools.show({}); }"],
  ['export default async (_: Input, c: Context): Promise<Output> => { await eval("c.tools.show({})"); return {}; };'],
])(
  "arguments and a direct eval, which see the context through the scope, are refused where written: %s",
  async line => {
    const [checked] = await checkTasks([task([line])], new AbortController().signal);
    const name = line.includes("eval") ? "eval" : "arguments";
    const message = expect.stringContaining("through the scope") as unknown;
    const refused = { file: "task.ts", line: 2, column: line.indexOf(name) + 1, code: "untraceable", message };
    expect(checked?.problems.filter(({ code }) => code === "untraceable")).toEqual([refused]);
  },
);

const assignments = [
  "(NAME as any) = other;",
  "NAME = other;",
  "(<any>NAME) = other;",
  "((NAME)! satisfies any) = other;",
  "(NAME<string>) = other;",
  'NAME += "";',
  "NAME ??= other;",
  "NAME++;",
  "--NAME;",
  "[NAME] = [other];",
  "[[NAME = other]] = [[]];",
  "[...NAME] = [];",
  "({ NAME } = { NAME: other });",
  "({ a: NAME } = { a: other });",
  "({ a: { b: NAME = other } } = { a: {} });",
  "({ ...NAME } = {});",
  "for (NAME of [other]) break;",
  "for (NAME in {}) break;",
];
const targets = {
  run: [
    "async function run(_: Input, c: Context): Promise<Output> { await c.tools.list({}); return {}; }",
    "const other = async (_: Input, c: any) => { await c.tools.show({}); return {}; };",
    "export default run;",
  ],
  review: [
    'async function review(t: Context["tools"]) { return t.list({}); }',
    "const other = async (t: any) => t.show({});",
    "export default async (_: Input, c: Context): Promise<Output> => { await review(c.tools); return {}; };",
  ],
};

test.each(
  assignments.flatMap(statement =>
    Object.keys(targets).flatMap(name =>
      [false, true].map((ignored): [string, boolean] => [statement.replaceAll("NAME", name), ignored]),
    ),
  ),
)(
  "a function declaration assigned as in %s, with @ts-ignore %s, is refused at the target",
  async (statement, ignored) => {
    const name = statement.includes("run") ? "run" : "review";
    const lines = [...targets[name]];
    lines.splice(2, 0, ...(ignored ? ["// @ts-ignore"] : []), statement);
    expect(await untraceable(lines)).toEqual([[ignored ? 5 : 4, statement.indexOf(name) + 1]]);
  },
);

test("a function declared twice with a body is followed neither as the default export nor as a helper", async () => {
  const exported = [
    "async function run(_: Input, c: Context): Promise<Output> { await c.tools.list({}); return {}; }",
    "// @ts-ignore",
    "async function run(_: Input, c: any): Promise<Output> { await c.tools.show({}); return {}; }",
    "export default run;",
  ];
  const helper = [
    "export default async (_: Input, c: Context): Promise<Output> => {",
    '  async function review(t: Context["tools"]) { return t.list({}); }',
    "  // @ts-ignore",
    "  async function review(t: any) { return t.show({}); }",
    "  await review(c.tools);",
    "  return {};",
    "};",
  ];
  const checked = await checkTasks([task(exported), task(helper)], new AbortController().signal);
  const refused = checked.map(({ problems }) => problems.filter(({ code }) => code === "untraceable"));
  expect(refused.map(each => each.map(({ line, column }) => [line, column]))).toEqual([[[5, 1]], [[6, 16]]]);
  expect(refused[0]?.[0]?.message).toContain("written in this file");
});

test("a function declaration read, called, passed or exported, and a property named eval or arguments, are not refused", async () => {
  const lines = [
    'async function helper(t: Context["tools"]) { return t.list({}); }',
    "function twice(x: number) { return x * 2; }",
    "export { twice };",
    "export default async (_: Input, c: Context): Promise<Output> => {",
    "  const all = [twice, { twice }, { f: helper }, [1].map(twice)];",
    "  const kind: typeof twice = twice;",
    "  const o = { eval: 1, arguments: 2 };",
    "  let n = 0;",
    "  n++;",
    "  [n] = [typeof twice === 'function' ? 1 : 0];",
    "  for (n of [o.eval, o.arguments]) void [all, kind, n];",
    "  await helper(c.tools);",
    "  return {};",
    "};",
  ];
  const [found] = await check(task(lines));
  expect(found).toEqual({ references: [at("list", 2, 55)], codes: [] });
});
