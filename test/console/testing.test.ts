import { expect, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { changed, saved } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";
import type { Typed } from "../../packages/web/src/task/test-panel/run.js";

import { openedConsole } from "./opened-console.js";

const source = `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => {
  const { found } = await tools.known({ key: input.to });
  const sent = await tools.send({ to: input.to, found });
  return { sent };
};
`;

/** The console over a server with a mail server, and a task of the draft that nothing is typed into yet. */
async function openedTask() {
  const { via } = await openedConsole();
  const mail = await mailServer();
  const connection = { op: "setConnection", name: "mail", driver: "mcp", address: mail.url, auth: null, tools: "all" };
  await changed(via, [connection]);
  const open = { ...createTask("greet", "export default () => ({});\n"), inputSchemaText: '{"type":"object"}' };
  await saved(via, [open]);
  const { draft } = await import("../../packages/web/src/saved/members.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  for (const store of [draft, settings]) {
    store.subscribe(() => undefined);
  }
  const task = await vi.waitFor(() => {
    expect(settings.snapshot().value?.connections).toHaveLength(1);
    return [...(draft.snapshot().value?.tasks.values() ?? [])][0] ?? expect.fail("The draft is not read");
  }, 10_000);
  const { sessionOf } = await import("../../packages/web/src/draft/session.js");
  const { linkedNow } = await import("../../packages/web/src/tasks/linked.js");
  return { mail, linked: linkedNow, session: sessionOf(task) };
}

/** Starts the test that is typed in the panel of a task, and answers what it shows once that has ended. */
async function testPanel(taskId: string) {
  const { startTest } = await import("../../packages/web/src/task/test-panel/start.js");
  const { testsOf } = await import("../../packages/web/src/task/test-panel/store.js");
  const { TestResultView } = await import("../../packages/web/src/task/test-panel/result-view.js");
  const { readRun } = await import("../../packages/web/src/run/read.js");
  return async (typed: Typed) => {
    await startTest({ taskId, typed: () => typed, writes: new Set() });
    const { tests, refusal } = testsOf(taskId);
    const [result = expect.fail(refusal)] = tests;
    return vi.waitFor(
      async () => {
        const told = await readRun(result.runId);
        const answer = told === "gone" ? expect.fail("There is no run") : told;
        expect(["succeeded", "failed"]).toContain(answer.run.status);
        return { answer, text: textOf(markup(TestResultView, { test: result, answer, versionId: result.versionId })) };
      },
      { timeout: 20_000, interval: 100 },
    );
  };
}

test("a task is tested with its write refused, then mocked, and then from that run", { timeout: 90_000 }, async () => {
  const { mail, linked, session } = await openedTask();
  const { targetKey } = await import("../../packages/web/src/draft/task-values.js");
  const { namedTools, readTools, toolList } = await import("../../packages/web/src/task/grant-tool/tools.js");
  const { runSource } = await import("../../packages/web/src/task/test-panel/recorded.js");
  await readTools();
  const offered = namedTools(toolList.snapshot().value ?? expect.fail("The tools are not read"), linked());
  const linkTo = (name: string) => {
    const { target } = offered.find(tool => tool.name === name) ?? expect.fail("There is no " + name);
    return target;
  };
  const [known, send] = [linkTo("kv/get"), linkTo("mail/send")];
  const tools = [
    { alias: "known", target: known, with: { namespace: "greet" } },
    { alias: "send", target: send },
  ];
  session.edit({ source, tools });
  const shown = await testPanel(session.task.taskId);

  const reading = [targetKey(known), "live"] as const;
  const nothing = { mocks: new Map<never, never>(), allowances: new Map<never, never>(), source: undefined };
  const typed: Typed = { ...nothing, input: '{"to":"Ada"}', modes: new Map([reading]) };
  const refused = await shown(typed);
  expect(refused.text).toMatch(
    /Test 1, failed, against the draft .*Stopped: mail\/send: Refused.* kv\/get found: false /,
  );

  const writing = targetKey(send);
  const mocks = new Map([[writing, '{"ok":"as typed"}']]);
  const mocked = await shown({ ...typed, modes: new Map([reading, [writing, "mocked"]]), mocks });
  expect(mocked.text).toMatch(/Test 2, succeeded, .* "ok": "as typed"/);

  const { startTest } = await import("../../packages/web/src/task/test-panel/start.js");
  const { testsOf } = await import("../../packages/web/src/task/test-panel/store.js");
  const { taskId, versionId } = session.task;
  const wrong: Typed = { ...typed, modes: new Map([[reading[0], "mocked"]]) };
  await startTest({ taskId, typed: () => wrong, writes: new Set() });
  const told = testsOf(taskId);
  expect(told.refusal).toBe("Nothing was started: some of what was typed does not fit, as is said above.");
  expect(told.refused?.faults.answers.get(reading[0])).toBe("This is not an answer that it gives: found is missing.");

  const from = runSource(mocked.answer) ?? expect.fail("The run tells nothing to test with");
  const pinned = new Map([reading[0], writing].map(id => [id, "pinned"] as const));
  const again = await shown({ ...nothing, input: JSON.stringify(from.input), modes: pinned, source: from });
  expect(again.text).toMatch(/Test 3, succeeded, .* "ok": "as typed"/);

  const { TestCompare } = await import("../../packages/web/src/task/test-panel/compare/view.js");
  const { TestResults } = await import("../../packages/web/src/task/test-panel/results.js");
  const { tests } = testsOf(taskId);
  const answers = new Map([refused, mocked, again].map(({ answer }) => [answer.run.runId, answer]));
  const compared = (of: typeof tests) => textOf(markup(TestCompare, { tests: of, answers, failures: new Map() }));
  expect(compared(tests)).toMatch(/Same input\. Nothing changed\. .* Test 2 Test 3 greet sent: {…} sent: {…} kv\/get /);
  expect(compared(tests.slice(1))).toMatch(
    /Same input\. 1 call differs\. The result changed: Failed: .* mail\/send differs Failed: .* ok: "as typed" /,
  );
  const results = textOf(markup(TestResults, { taskId, tests, versionId, shown: true }));
  expect(results).toContain("Compare Test 1 Test 2 Test 3 with Test 1 Test 2 Test 3 Reading the run of test 2…");
  expect(mail.calls).toEqual([]);
});
