import { expect, it, vi } from "vitest";

import { isClean, isSound } from "../../../../src/saved/check/result.js";
import type { StoredCase } from "../../../../src/saved/save/authored.js";
import { check, checkJob, verdicts } from "../../../support/saved/reports.js";
import { id } from "../../../support/saved/saving.js";
import {
  type GivenCase,
  type GivenTask,
  interfaceOf,
  objectOf,
  selection,
  taskCall,
  toolCall,
} from "../../../support/saved/selections.js";

// Each check starts a compiler, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const mail = interfaceOf(objectOf({ to: "string" }), objectOf({ sent: "boolean" }));
const offline = { id: id("c1"), name: "mail", basis: null, tools: [] };
const calls = `import type { Context } from "./types.js";
export default async (_: object, { tools }: Context) => ({ done: (await tools.callee({ to: "a" })).sent });
`;
const caller: GivenTask = {
  source: calls,
  input: objectOf({ id: "string" }),
  output: objectOf({ done: "boolean" }),
  tools: [toolCall("c1", "send", { expected: mail })],
};
type Fixture = StoredCase["fixtures"][number];
const toMail = { spelling: "", target: { kind: "connection", id: id("c1"), tool: "send" } } as const;
const mock = (outputText: string, link: Fixture["link"] = toMail): Fixture => ({ kind: "mock", link, outputText });
const recorded = (inputText: string, outputText = '{"sent":true}'): Fixture => ({
  kind: "recorded",
  link: toMail,
  inputText,
  outputText,
});
const whole: GivenCase = { of: "a", inputText: '{"id":"1"}', fixtures: [mock('{"sent":true}')] };
const testOf = { kind: "test", root: id("a"), caseId: "one" } as const;

const reportOn = (one: Partial<GivenCase>, tasks: Record<string, GivenTask> = { a: caller }) =>
  check({ tasks, cases: { one: { ...whole, ...one } }, connections: [offline], scope: testOf });

it("a test whose every outside call is mocked passes with the server away", async () => {
  const report = await reportOn({ expectedOutputText: '{"done":true}' });
  expect(verdicts(report)).toEqual({ a: "valid" });
  expect(isClean(report)).toBe(true);
});

it("an answer to one input alone leaves the interface outstanding", async () => {
  const report = await reportOn({ fixtures: [recorded('{"to":"a"}')] });
  expect([isSound(report), isClean(report)]).toEqual([true, false]);
  expect(report.tasks[0]?.unresolved).toHaveLength(1);
});

it("a mock of a tool without an interface does not make up for it", async () => {
  const report = await reportOn({}, { a: { ...caller, tools: [toolCall("c1", "send")] } });
  expect(verdicts(report)).toEqual({ a: "incomplete" });
  expect(isSound(report)).toBe(false);
});

const differ = { code: "incompatible", message: "Bindings to this tool expect different interfaces", field: "tools" };
/** As `caller`, for a tool that gives more. */
const other: GivenTask = {
  ...caller,
  tools: [toolCall("c1", "send", { expected: { ...mail, output: objectOf({ sent: "boolean", id: "string" }) } })],
};

it("one check takes one interface for a tool that nobody can ask for, and a test looks at its own tasks alone", async () => {
  const given = {
    tasks: { a: caller, b: other },
    cases: { one: whole, two: { ...whole, of: "b", fixtures: [mock('{"sent":true,"id":"1"}')] } },
    connections: [offline],
  };
  const review = await check(given);
  expect(review.tasks.map(({ findings }) => findings)).toEqual([
    [{ ...differ, alias: "callee" }],
    [{ ...differ, alias: "callee" }],
  ]);
  expect(review.cases.map(({ findings }) => findings)).toEqual([[], []]);
  expect(review.workspace.findings).toEqual([]);
  expect(isClean(await check({ ...given, scope: testOf }))).toBe(true);
});

it("no answer settles two bindings of one task that expect different interfaces, also if it fits both", async () => {
  const loose = { ...mail, output: { type: "object" } };
  const tools = [...(caller.tools ?? []), toolCall("c1", "send", { expected: loose }, "second")];
  const report = await reportOn({}, { a: { ...caller, tools } });
  expect(report.tasks[0]?.findings).toEqual([
    { ...differ, alias: "callee" },
    { ...differ, alias: "second" },
  ]);
  expect(report.cases[0]?.findings).toEqual([]);
  expect(isClean(report)).toBe(false);
});

it("interfaces whose members have another order are one, which an answer is held to once", async () => {
  const { type, properties, ...rest } = mail.output;
  const turned = { input: mail.input, output: { ...rest, properties, type } as typeof mail.output };
  const tools = [...(caller.tools ?? []), toolCall("c1", "send", { expected: turned }, "second")];
  const tasks = { a: { ...caller, tools } };
  expect(isClean(await reportOn({}, tasks))).toBe(true);
  const unfit = await reportOn({ fixtures: [mock('{"sent":1}'), recorded('{"to":"a"}', '{"sent":1}')] }, tasks);
  expect(verdicts(unfit)).toEqual({ a: "incomplete" });
  expect(unfit.cases[0]?.findings).toMatchObject([
    { code: "schema_mismatch", fixture: 0 },
    { code: "schema_mismatch", fixture: 1 },
  ]);
});

it.each<[string, Partial<GivenCase>, object]>([
  ["an input that the task does not take", { inputText: '{"id":1}' }, { code: "schema_mismatch", field: "inputText" }],
  ["an input that is no JSON", { inputText: "secret" }, { code: "malformed", field: "inputText" }],
  [
    "an output that the task does not give",
    { expectedOutputText: '{"done":"secret"}' },
    { code: "schema_mismatch", field: "expectedOutputText" },
  ],
  [
    "a mock that the target does not give",
    { fixtures: [mock('{"sent":"secret"}')] },
    { code: "schema_mismatch", field: "fixtures", fixture: 0 },
  ],
  [
    "a recorded input that the target does not take",
    { fixtures: [mock('{"sent":true}'), recorded('{"to":1}')] },
    { code: "schema_mismatch", field: "fixtures", fixture: 1 },
  ],
  [
    "a second mock of one target",
    { fixtures: [mock('{"sent":true}'), mock('{"sent":true}')] },
    { code: "repeated_mock", field: "fixtures", fixture: 1 },
  ],
  [
    "an answer for what is gone",
    {
      fixtures: [
        ...(whole.fixtures ?? []),
        mock("{}", { spelling: "secret", target: { kind: "task", id: id("gone") } }),
      ],
    },
    { code: "broken_target", field: "fixtures", fixture: 1 },
  ],
])("%s is a finding of the case", async (_name, one, finding) => {
  const report = await reportOn(one);
  expect(report.cases).toMatchObject([{ caseId: "one", findings: [finding], omitted: 0 }]);
  expect(report.cases[0]?.findings).toHaveLength(1);
  expect(isSound(report)).toBe(false);
  expect(JSON.stringify(report)).not.toContain("secret");
});

it("an answer in place of a task is held to what that task gives now", async () => {
  const tasks = (output: GivenTask["output"]) => ({
    a: { ...caller, source: calls, tools: [taskCall("b")] },
    b: { input: mail.input, ...(output && { output }), source: "export default () => ({ sent: true });\n" },
  });
  const link = { spelling: "", target: { kind: "task", id: id("b") } } as const;
  const fixtures = [mock('{"sent":true}', link)];
  expect(isClean(await reportOn({ fixtures }, tasks(mail.output)))).toBe(true);
  const report = await reportOn({ fixtures }, tasks(objectOf({ sent: "string" })));
  expect(report.cases[0]?.findings).toMatchObject([{ code: "schema_mismatch", fixture: 0 }]);
});

it("a test looks at what its root reaches and at its own case alone, and a review at everything", async () => {
  const tasks = { a: caller, b: { source: "export default () => {" } };
  const cases = { one: whole, two: { ...whole, inputText: "{}" } };
  const given = { tasks, cases, connections: [offline] };
  expect(isClean(await check({ ...given, scope: testOf }))).toBe(true);
  const review = await check(given);
  expect(verdicts(review)).toEqual({ a: "incomplete", b: "invalid TS1005" });
  expect(review.cases.map(({ findings }) => findings.length)).toEqual([0, 1]);
});

it("a case, a task or a product that is not what the snapshot has is never passed, nor held against its author", async () => {
  const job = selection({
    tasks: { a: caller },
    cases: { one: whole, two: whole },
    connections: [offline],
    scope: testOf,
  });
  const { tasks, cases } = selection({ tasks: { a: {} }, cases: { one: { ...whole, inputText: "{}" } } });
  const other = { ...job, cases: [...cases, ...job.cases.slice(1)] };
  const damaged = { state: "unavailable", attemptId: "attempt", reason: "damaged_record" };
  expect(await checkJob(other)).toEqual(damaged);
  expect(await checkJob({ ...job, cases: [] })).toEqual(damaged);
  expect(await checkJob({ ...job, tasks: [] })).toEqual(damaged);

  const [task] = job.tasks;
  const [stranger] = tasks;
  for (const record of [
    { ...task, authored: stranger?.authored },
    { ...task, product: stranger?.product },
    { ...task, product: Buffer.from("[]") },
    { ...task, product: null },
  ]) {
    const result = await checkJob({ ...job, tasks: [record as never] });
    expect(result).toMatchObject({ state: "checked", report: { tasks: [{ isLocalComplete: false, findings: [] }] } });
  }
});

it("two checks of one selection report alike, however its members were listed", async () => {
  const job = selection({
    tasks: { b: { source: "export default () => {" }, a: { tools: [taskCall("b")] } },
    cases: { two: whole, one: whole },
  });
  const { subject } = job;
  const turned = { ...subject, tasks: subject.tasks.toReversed(), cases: subject.cases.toReversed() };
  const result = await checkJob(job);
  expect(result).toMatchObject({
    report: { tasks: [{ taskId: "a" }, { taskId: "b" }], cases: [{ caseId: "one" }, { caseId: "two" }] },
  });
  expect(await checkJob({ ...job, subject: turned })).toEqual(result);
});

it("a save looks at the changed tasks, at their callers and at what these reach", async () => {
  const tasks = {
    a: { tools: [taskCall("b")] },
    b: {},
    c: { source: "export default () => {" },
    d: { tools: [taskCall("a"), taskCall("c", {}, "other")] },
  };
  const save = (changed: readonly string[], callers: readonly string[]) =>
    ({ kind: "save", draft: 2n, coverage: { changed: changed.map(id), callers: callers.map(id) } }) as const;
  expect(verdicts(await check({ tasks, scope: save(["b", "gone"], ["a"]) }))).toEqual({ a: "valid", b: "valid" });
  expect(verdicts(await check({ tasks, scope: save(["a"], ["d"]) }))).toEqual({
    a: "valid",
    b: "valid",
    c: "invalid TS1005",
    d: "blocked",
  });
});
