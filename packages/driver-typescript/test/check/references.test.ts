import { expect, test, vi } from "vitest";

import { type CheckedTask, checkTasks, type CheckTask } from "@quasit/driver-typescript";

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

/** Alias, line and column of a reference in the task's file, which counts its import as line 1. */
type Reference = [alias: string, line: number, column: number];

/** What the check says of each of `tasks`, by its name. They share one program, since each program takes long. */
async function checkNamed<T>(tasks: Record<string, CheckTask>, answer: (checked: CheckedTask) => T) {
  const checked = await checkTasks(Object.values(tasks), new AbortController().signal);
  return Object.fromEntries(Object.keys(tasks).map((name, index) => [name, checked[index] && answer(checked[index])]));
}

const mapValues = <T, U>(values: Record<string, T>, change: (value: T, name: string) => U) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, change(value, name)]));

const referencesAndCodes = ({ references, problems }: CheckedTask) => ({
  references: references.map(({ alias, line, column }): Reference => [alias, line, column]),
  codes: problems.map(({ code }) => code),
});

const refusals = ({ problems }: CheckedTask) => problems.filter(({ code }) => code === "untraceable");
const untraceable = (checked: CheckedTask) => refusals(checked).map(({ line, column }) => [line, column]);

const followed: Record<string, { lines: string[]; references: Reference[]; codes?: string[] }> = {
  "a property access or an element access by a literal, wrapped or not": {
    lines: [
      "export default async (_: Input, context: Context): Promise<Output> => {",
      "  const t = context.tools;",
      '  await t.list({}); await t?.show({}); await context["tools"]["route-ticket"]({});',
      "  await (t).list({}); await t!.show({}); await t[`list`]({});",
      "  return {};",
      "};",
    ],
    references: [
      ["list", 4, 11],
      ["show", 4, 30],
      ["route-ticket", 4, 63],
      ["list", 5, 13],
      ["show", 5, 32],
      ["list", 5, 50],
    ],
  },
  "a destructuring with literal names, in a declaration and in a parameter": {
    lines: [
      'const pick = async ({ show }: Context["tools"]) => show({});',
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const { "route-ticket": route, list } = tools;',
      "  return (await pick(tools), await list({}), route({}));",
      "};",
    ],
    references: [
      ["show", 2, 23],
      ["route-ticket", 4, 11],
      ["list", 4, 34],
    ],
  },
  "the tools destructured inside the default export's parameter": {
    lines: ["export default (_: Input, { tools: { show } }: Context): Promise<Output> => show({});"],
    references: [["show", 2, 38]],
  },
  "the tools passed to a helper of the task, or held by a variable": {
    lines: [
      'async function review(x: number, tools: Context["tools"]) {',
      "  return x ? tools.show({}) : {};",
      "}",
      'const forward = (t: Context["tools"]) => t["route-ticket"]({});',
      "export default async (_: Input, context: Context): Promise<Output> => {",
      "  const held = context.tools;",
      "  const again: Context['tools'] = held;",
      "  return (await review(1, again), await forward(held), again.list({}));",
      "};",
    ],
    references: [
      ["show", 3, 20],
      ["route-ticket", 5, 44],
      ["list", 9, 62],
    ],
  },
  "a cast to the same type, a parameter's default, a function's own this and a call where it is written": {
    lines: [
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const cast = tools as Context["tools"];',
      '  const call = (t: Context["tools"] = cast) => t.show({});',
      '  return (await call(), await bound(cast), ((t: Context["tools"]) => t.list({}))(cast));',
      "};",
      'function bound(this: void, t: Context["tools"]) { return t.show({}); }',
    ],
    references: [
      ["show", 4, 50],
      ["list", 5, 72],
      ["show", 7, 60],
    ],
  },
  "the context held by a variable, or passed to a helper whose parameter is Context": {
    lines: [
      "const helper = (c: Context) => c.tools.list({});",
      "export default async (_: Input, context: Context): Promise<Output> => {",
      "  const held: Context = context;",
      '  return (await helper(held), held["tools"].show({}));',
      "};",
    ],
    references: [
      ["list", 2, 40],
      ["show", 5, 45],
    ],
  },
  "what runs in a class, unlike an interface, which never runs": {
    lines: [
      "export default async (_: Input, c: Context): Promise<Output> => {",
      "  class C extends (c.tools.list({}), class {}) {}",
      "  interface Shape { [c.tools.show]: unknown }",
      '  class D implements Pick<typeof c.tools, "show"> { show = c.tools.show; }',
      "  return (void [C, {} as Shape, D], {});",
      "};",
    ],
    references: [
      ["list", 3, 28],
      ["show", 5, 68],
    ],
    codes: ["TS2464"],
  },
  "no type": {
    lines: [
      'type Shown = Awaited<ReturnType<Context["tools"]["show"]>>;',
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      "  const listed: typeof tools.list | undefined = undefined;",
      "  const shown: Shown | undefined = undefined;",
      "  return listed ?? shown ?? {};",
      "};",
    ],
    references: [],
  },
  "a task with a type error": {
    lines: [
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      '  const n: number = "x";',
      "  return n ? tools.list({}) : {};",
      "};",
    ],
    references: [["list", 4, 20]],
    codes: ["TS2322"],
  },
  "a task with a syntax error": {
    lines: [
      "export default async (_: Input, { tools }: Context): Promise<Output> => {",
      "  return tools.list({}) +;",
      "};",
    ],
    references: [["list", 3, 16]],
    codes: ["TS1109"],
  },
  "a default export declared with an overload": {
    lines: [
      "export default function f(_: Input, c: Context): Promise<Output>;",
      "export default async function f(_: Input, c: Context) { return c.tools.list({}); }",
    ],
    references: [["list", 3, 72]],
  },
  "a default export cast to its type": {
    lines: [
      "export default (async (_: Input, c: Context) => c.tools.list({})) as (i: Input, c: Context) => Promise<Output>;",
    ],
    references: [["list", 2, 57]],
  },
  "a default export reached through two names": {
    lines: [
      "const impl = async (_: Input, c: Context) => c.tools.list({});",
      "const run: (i: Input, c: Context) => Promise<Output> = impl;",
      "export default run;",
    ],
    references: [["list", 2, 54]],
  },
  "a default export whose parameters get their types from a variable": {
    lines: [
      "const run: (i: Input, c: Context) => Promise<Output> = async (_, c) => c.tools.list({});",
      "export default run;",
    ],
    references: [["list", 2, 80]],
  },
  "a function declaration that is read, and a property named eval or arguments": {
    lines: [
      'async function helper(t: Context["tools"]) { return t.list({}); }',
      "function twice(x: number) { return x * 2; }",
      "export { twice };",
      "export default async (_: Input, c: Context): Promise<Output> => {",
      "  const all = [twice, { twice }, { f: helper }, [1].map(twice)];",
      "  const o = { eval: 1, arguments: 2 };",
      "  let n = 0;",
      "  n++;",
      "  [n] = [typeof twice === 'function' ? 1 : 0];",
      "  for (n of [o.eval, o.arguments]) void [all, n];",
      "  await helper(c.tools);",
      "  return {};",
      "};",
    ],
    references: [["list", 2, 55]],
  },
};

test("every use of the tools is followed to the tool it names", async () => {
  const found = await checkNamed(
    mapValues(followed, ({ lines }) => task(lines)),
    referencesAndCodes,
  );
  expect(found).toEqual(mapValues(followed, ({ references, codes = [] }) => ({ references, codes })));
});

const helpers = [
  'function overloaded(t: Context["tools"]): void;',
  "function overloaded(t: unknown) { return t; }",
  'function spread(...t: Context["tools"][]) { return t; }',
  'function third(a: number, t: Context["tools"], x: unknown) { return [a, t.list, x]; }',
];

/** Statements that could hide a tool, each with the text at which every one of its problems starts. */
const hiding: Record<string, string[]> = {
  'const k = "list" as string; void tools[k];': ["tools[k]"],
  "const { list, ...rest } = tools; void list;": ["...rest"],
  'const { ["list"]: listed } = tools; void listed;': ['["list"]'],
  "void { ...tools };": ["tools"],
  "void { tools };": ["tools"],
  "void [tools];": ["tools"],
  "const get = () => tools;": ["tools"],
  "void (tools as unknown);": ["tools"],
  "const kept = tools satisfies object; void kept.list;": ["tools"],
  "Object.keys(tools);": ["tools"],
  'Object.keys(tools as Context["tools"]);': ["tools"],
  "Object.keys(true ? tools : tools);": ["true", "tools :", "tools)"],
  "const other = tools; Object.keys(tools ?? other);": ["tools ??", "other)"],
  "tools.valueOf();": ["tools"],
  "JSON.stringify(context);": ["context)"],
  "context.valueOf();": ["context"],
  "const held: unknown = tools;": ["tools"],
  "let held: unknown; held = tools;": ["held = tools", "tools;"],
  "const same = <T,>(x: T) => x; void same(tools);": ["same(tools)", "tools)"],
  'let f = (t: Context["tools"]) => t.list({}); void f(tools);': ["tools)"],
  'const o = { m: (t: Context["tools"]) => t.list({}) }; void o.m(tools);': ["tools)"],
  "class C extends (Object.keys(tools), class {}) {}": ["tools"],
  "const g = (Object.keys(tools), <T,>(x: T) => x)<string>; void g;": ["tools"],
  "overloaded(tools);": ["tools"],
  'const typed: (t: Context["tools"]) => unknown = (t: any) => Object.keys(t); typed(tools);': ["tools)"],
  "spread(tools);": ["tools)"],
  "third(...([1, 2] as [number, number]), tools);": ["tools)"],
  "const take = (c: { tools: unknown }) => c; take(context);": ["context)"],
  "const { tools: other = {} as any } = context; void other;": ["tools: other"],
};

test("every use that could hide a tool is refused where it is written", async () => {
  const around = (statement: string) => [
    "export default async (_: Input, context: Context): Promise<Output> => {",
    "  const { tools } = context;",
    "  " + statement,
    "  return {};",
    "};",
    ...helpers,
  ];
  const found = await checkNamed(
    mapValues(hiding, (_, statement) => task(around(statement))),
    untraceable,
  );
  const expected = mapValues(hiding, (texts, statement) => texts.map(text => [4, statement.indexOf(text) + 3]));
  expect(found).toEqual(expected);
});

const ownMessage = "The default export's second parameter is typed `Context`";
const elsewhere = "The default export is a function written in this file";

/** Default exports whose body could reach the tools unread, each with the line of the export and what is said there. */
const hidingExports: [lines: string[], line: number, message: string][] = [
  [["export default async (_: Input, context: any): Promise<Output> => context.tools.list({});"], 2, ownMessage],
  [["export default async (_: Input, { tools }: { tools: any }): Promise<Output> => tools.list({});"], 2, ownMessage],
  [["export default async (...args: [Input, Context]): Promise<Output> => args[1].tools.list({});"], 2, ownMessage],
  [["export default async <C,>(_: Input, context: C): Promise<Output> => (context, {});"], 2, ownMessage],
  [
    [
      "export default function f(_: Input, c: Context): Promise<Output>;",
      "export default async function f(_: Input, c: any) { return c.tools.list({}); }",
    ],
    2,
    ownMessage,
  ],
  [
    [
      "const impl = async (_: Input, c: any) => c.tools.list({});",
      "const run: (i: Input, c: Context) => Promise<Output> = impl;",
      "export default run;",
    ],
    4,
    ownMessage,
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
];

test("a default export that is not one function of this file typed Context is refused at the export", async () => {
  const cases = Object.fromEntries(hidingExports.map(([lines, ...refused]) => [lines.join("\n"), { lines, refused }]));
  const found = await checkNamed(
    mapValues(cases, ({ lines }) => task(lines)),
    refusals,
  );
  const problem = { file: "task.ts", column: 1, code: "untraceable" };
  const expected = mapValues(cases, ({ refused: [line, message] }) => [
    { ...problem, line, message: expect.stringContaining(message) as unknown },
  ]);
  expect(found).toEqual(expected);
});

test("a default export without a second parameter, one exported by name, and a task with no tools are not refused", async () => {
  const tasks = {
    "no second parameter": task(["export default async (_: Input): Promise<Output> => ({});"]),
    "exported by name": task([
      "const run = (_: Input, { tools }: Context): Promise<Output> => tools.list({});",
      "export { run as default };",
    ]),
    "no tools": task(
      ["export default (_: Input, context: Context): Output => JSON.parse(JSON.stringify(context));"],
      [],
    ),
  };
  expect(await checkNamed(tasks, untraceable)).toEqual(mapValues(tasks, () => []));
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

test("arguments and a direct eval, which see the context through the scope, are refused where written", async () => {
  const reaching = {
    arguments:
      "export default async function (_: Input, c: Context) { const all = arguments; return all[1].tools.show({}); }",
    eval: 'export default async (_: Input, c: Context): Promise<Output> => { await eval("c.tools.show({})"); return {}; };',
  };
  const found = await checkNamed(
    mapValues(reaching, source => task([source])),
    untraceable,
  );
  expect(found).toEqual(mapValues(reaching, (source, name) => [[2, source.indexOf(name) + 1]]));
});

/** Every way to assign to a function declaration, whose name the reading trusts to reach the function written there. */
const assignments = [
  "run = other;",
  "(run as any) = other;",
  "run ??= other;",
  "run++;",
  "[run] = [other];",
  "[[run = other]] = [[]];",
  "[...run] = [];",
  "({ run } = { run: other });",
  "({ a: run } = { a: other });",
  "({ ...run } = {});",
  "for (run of [other]) break;",
];

test("a function declaration that is assigned is refused at the target, though TypeScript is told to ignore it", async () => {
  const around = (statement: string) => [
    "async function run(_: Input, c: Context): Promise<Output> { await c.tools.list({}); return {}; }",
    "const other = async (_: Input, c: any) => { await c.tools.show({}); return {}; };",
    "// @ts-ignore",
    statement,
    "export default run;",
  ];
  const found = await checkNamed(
    Object.fromEntries(assignments.map(statement => [statement, task(around(statement))])),
    untraceable,
  );
  expect(found).toEqual(
    Object.fromEntries(assignments.map(statement => [statement, [[5, statement.indexOf("run") + 1]]])),
  );
});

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
