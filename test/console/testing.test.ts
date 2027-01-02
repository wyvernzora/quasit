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
  const linked = () => ({
    tasks: draft.snapshot().value?.tasks ?? new Map<never, never>(),
    connections: settings.snapshot().value?.connections,
  });
  return { mail, linked, session: sessionOf(task) };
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
    return { spelling: name, target };
  };
  const [known, send] = [linkTo("kv/get"), linkTo("mail/send")];
  const tools = [
    { alias: "known", link: known, with: { namespace: "greet" } },
    { alias: "send", link: send },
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

  const from = runSource(mocked.answer) ?? expect.fail("The run tells nothing to test with");
  const pinned = new Map([reading[0], writing].map(id => [id, "pinned"] as const));
  const again = await shown({ ...nothing, input: JSON.stringify(from.input), modes: pinned, source: from });
  expect(again.text).toMatch(/Test 3, succeeded, .* "ok": "as typed"/);
  expect(mail.calls).toEqual([]);
});
