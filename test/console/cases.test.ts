import { expect, onTestFinished, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { taskIdOf } from "../../packages/server/test/support/saved/by-name.js";
import { changed, saved } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import type { CaseTest } from "../../packages/web/src/cases/verdict.js";
import type { Typed } from "../../packages/web/src/task/test-panel/run.js";

import { openedConsole } from "./opened-console.js";

const sourceOf = (name: string) => `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => {
  const { ok } = await tools.send({ to: input.to });
  const { level } = await tools.rank({ to: input.to });
  return { ${name}: ok, level };
};
`;

/** What is sent to each path, and a way to have the next request to one be carried out with its answer lost. */
function lostAnswers() {
  const sent: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const lost = new Set<string>();
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", async (input: string, init: { readonly body?: string } = {}) => {
    const answer = await fetch(input, init);
    sent.push({ path: input, body: JSON.parse(init.body ?? "{}") as Record<string, unknown> });
    if (lost.delete(input)) {
      throw new TypeError("Failed to fetch");
    }
    return answer;
  });
  const bodiesOf = (path: string) => sent.filter(each => each.path === path).map(({ body }) => body);
  return { bodiesOf, lose: (path: string) => lost.add(path) };
}

interface Seen {
  readonly taskId: string;
  readonly versionId: string;
}

/** The console over a task that sends a mail and calls a task, with a case of it that answers nothing. */
async function openedTask() {
  const { via } = await openedConsole();
  const mail = await mailServer();
  const connection = { op: "setConnection", name: "mail", driver: "mcp", address: mail.url, auth: null, tools: "all" };
  await changed(via, [connection]);
  const anyInput = { inputSchemaText: '{"type":"object"}' };
  const ranking = { ...createTask("rank", 'export default () => ({ level: "by the task" });\n'), ...anyInput };
  const tools = [
    { alias: "send", select: "mail/send" },
    { alias: "rank", select: "rank" },
  ];
  const { tasks } = await saved(via, [ranking, { ...createTask("greet", sourceOf("sent"), tools), ...anyInput }]);
  const [greet, rank] = ["greet", "rank"].map(name => {
    const { taskId, versionId } =
      tasks.find(({ taskId }) => taskId === taskIdOf(name)) ?? expect.fail("No task " + name);
    return { taskId, versionId };
  }) as [Seen, Seen];
  const { taskId } = greet;
  await saved(via, [{ op: "createCase", taskId, name: "bare", inputText: '{"to":"Ada"}' }], [greet]);
  const { draft } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  for (const store of [draft, settings]) {
    onTestFinished(store.subscribe(() => undefined));
  }
  const caseNamed = (name: string) =>
    vi.waitFor(() => draft.snapshot().value?.cases.find(each => each.name === name) ?? expect.fail("No case " + name));
  await caseNamed("bare");
  const seenOf = (id: string) => {
    const { versionId } = draft.snapshot().value?.tasks.get(id) ?? expect.fail("No task " + id);
    return { taskId: id, versionId };
  };
  return { via, mail, taskId, rank, draft, caseNamed, seenOf };
}

type Opened = Awaited<ReturnType<typeof openedTask>>;

/** Runs a case by its name in the way of the tab, and tells what its row says of a result. */
async function caseTab({ taskId, draft, caseNamed }: Opened) {
  const { runCases } = await import("../../packages/web/src/cases/tests.js");
  const { resultWords } = await import("../../packages/web/src/cases/verdict.js");
  const wordsOf = (result?: CaseTest) => {
    const { text, detail } = resultWords(result, draft.snapshot().value);
    return [text, detail];
  };
  const run = async (name: string) => {
    const [result] = (await runCases(taskId, [await caseNamed(name)])) ?? [];
    return { result, words: wordsOf(result) };
  };
  return { run, wordsOf };
}

const nothing = { mocks: new Map<never, never>(), allowances: new Map<never, never>(), source: undefined };

/** What is typed in the panel of the task where both things that it calls are mocked. */
async function mockedTest({ taskId, draft }: Opened): Promise<Typed> {
  const { targetKey } = await import("../../packages/web/src/draft/task-values.js");
  const { tools = [] } = draft.snapshot().value?.tasks.get(taskId) ?? {};
  const [send = "", rank = ""] = tools.map(tool => targetKey(tool.target));
  const answers = [[send, '{"ok":"yes"}'] as const, [rank, '{"level":"high"}'] as const];
  const modes = new Map(answers.map(([id]) => [id, "mocked"] as const));
  return { ...nothing, input: '{"to":"Ada"}', modes, mocks: new Map(answers) };
}

/** What the panel holds once it has taken a case of which every answer has a target. */
async function openedCase(version: Awaited<ReturnType<Opened["caseNamed"]>>): Promise<Typed> {
  const { readCases } = await import("../../packages/web/src/saved/members.js");
  const { caseSource } = await import("../../packages/web/src/cases/source.js");
  const { linkedNow } = await import("../../packages/web/src/tasks/linked.js");
  const [whole = expect.fail("The case is not read")] = await readCases([version]);
  const source = caseSource(whole, linkedNow());
  const modes = new Map(source.recorded.map(({ id }) => [id, "pinned"] as const));
  return { ...nothing, input: JSON.stringify(source.input), modes, source };
}

/** Runs a test in the panel of the task, which succeeds, and answers its run. */
async function tested({ taskId }: Opened, typed: Typed) {
  const { startTest } = await import("../../packages/web/src/task/test-panel/start.js");
  const { testsOf } = await import("../../packages/web/src/task/test-panel/store.js");
  const { readRun } = await import("../../packages/web/src/run/read.js");
  await startTest({ taskId, typed: () => typed, writes: new Set() });
  const { tests, refusal } = testsOf(taskId);
  const { runId, answers } = tests[0] ?? expect.fail(refusal);
  const told = await vi.waitFor(
    async () => {
      const answer = await readRun(runId);
      return answer !== "gone" && answer.run.status === "succeeded" ? answer : expect.fail("It has not succeeded");
    },
    { timeout: 20_000, interval: 100 },
  );
  return { told, answers };
}

test("a test is saved as a case, which is run, renamed, opened and deleted", { timeout: 90_000 }, async () => {
  const opened = await openedTask();
  const { mail, taskId, rank, draft, via } = opened;
  const { bodiesOf, lose } = lostAnswers();
  const { told, answers } = await tested(opened, await mockedTest(opened));

  const { madeCase } = await import("../../packages/web/src/cases/made.js");
  const { createCase, deleteCase, renameCase } = await import("../../packages/web/src/cases/edits.js");
  const made = madeCase(told, answers);
  const late = "fault" in made ? expect.fail(made.fault) : made;
  await saved(via, [{ op: "renameTask", taskId: rank.taskId, name: "order" }]);
  lose("/v2/draft/saves");
  expect(await createCase(taskId, "late", late)).toBe("saved");
  expect(await createCase(taskId, "late", late)).toEqual({ refusal: "The task has a case with that name already." });
  const { caseId } = await opened.caseNamed("late");
  expect(
    draft
      .snapshot()
      .value?.cases.map(({ name }) => name)
      .sort(),
  ).toEqual(["bare", "late"]);

  const { run, wordsOf } = await caseTab(opened);
  const started = bodiesOf("/v2/runs").length;
  const checked = bodiesOf("/v2/checks/test").length;
  lose("/v2/runs");
  const passed = await run("late");
  expect(passed.words).toEqual(["Passed", undefined]);
  const { snapshotId } = draft.snapshot().value ?? {};
  const asked = { root: taskId, may: { live: [], modelGrants: [] }, given: { caseId }, snapshotId };
  expect(bodiesOf("/v2/checks/test").slice(checked)).toEqual([asked]);
  expect(
    bodiesOf("/v2/runs")
      .slice(started)
      .map(({ start }) => start),
  ).toMatchObject([asked]);

  expect((await run("bare")).words).toEqual(["Not judged", "The case has no answer for mail/send."]);
  expect(mail.calls).toEqual([]);

  await saved(via, [{ op: "editTask", taskId, source: sourceOf("moved") }], [opened.seenOf(taskId)]);
  await vi.waitFor(() => {
    expect(draft.snapshot().value?.tasks.get(taskId)?.source).toContain("moved");
  }, 10_000);
  expect(wordsOf(passed.result)).toEqual(["Not run as it is now", "An earlier version passed."]);
  expect((await run("late")).words).toEqual(["Failed", 'Got moved: "yes", level: "high"']);

  const seen = await opened.caseNamed("late");
  expect(await renameCase(seen, "bare")).toEqual({ refusal: "The task has a case with that name already." });
  expect(await renameCase(seen, "at night")).toBe("saved");
  const renamed = await opened.caseNamed("at night");
  expect(renamed.caseId).toBe(caseId);

  const again = await tested(opened, await openedCase(renamed));
  expect(again.told.tree.calls[0]?.output).toEqual({ moved: "yes", level: "high" });
  expect(bodiesOf("/v2/runs").at(-1)?.start).toMatchObject({ may: asked.may });
  expect(mail.calls).toEqual([]);

  expect(await deleteCase(renamed)).toBe("saved");
  await vi.waitFor(() => {
    expect(draft.snapshot().value?.cases.map(({ name }) => name)).toEqual(["bare"]);
  });

  await saved(via, [{ op: "editTask", taskId, tools: [] }], [opened.seenOf(taskId)]);
  const sent = bodiesOf("/v2/draft/saves").length;
  for (const name of ["mail/send", "rank"]) {
    const answers = late.answers.filter(answer => answer.name === name);
    const refusal = expect.stringContaining("cannot call " + name) as string;
    expect(await createCase(taskId, "later", { ...late, answers })).toEqual({ refusal });
  }
  expect(bodiesOf("/v2/draft/saves")).toHaveLength(sent);
});
