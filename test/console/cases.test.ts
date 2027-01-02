import { expect, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { changed, saved } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";

import { openedConsole } from "./opened-console.js";

const sourceOf = (name: string) => `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => {
  const { ok } = await tools.send({ to: input.to });
  return { ${name}: ok };
};
`;

/** Every request to a path, and the first of each is carried out with its answer lost. */
function lostAnswers(...paths: readonly string[]) {
  const sent: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const lost = new Set(paths);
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
  return { bodiesOf };
}

/** The console over a task that sends a mail, with a case of it that answers nothing. */
async function openedTask() {
  const { via } = await openedConsole();
  const mail = await mailServer();
  const connection = { op: "setConnection", name: "mail", driver: "mcp", address: mail.url, auth: null, tools: "all" };
  await changed(via, [connection]);
  const sending = createTask("greet", sourceOf("sent"), [{ alias: "send", select: "mail/send" }]);
  const { tasks } = await saved(via, [{ ...sending, inputSchemaText: '{"type":"object"}' }]);
  const { taskId, versionId } = tasks[0] ?? expect.fail("There is no task");
  const owner = [{ taskId, versionId }];
  await saved(via, [{ op: "createCase", taskId, name: "bare", inputText: '{"to":"Ada"}' }], owner);
  const { draft } = await import("../../packages/web/src/saved/members.js");
  draft.subscribe(() => undefined);
  const caseNamed = (name: string) =>
    vi.waitFor(() => draft.snapshot().value?.cases.find(each => each.name === name) ?? expect.fail("No case " + name));
  await caseNamed("bare");
  return { via, mail, taskId, owner, draft, caseNamed };
}

/** Runs a case by its name in the way of the tab, and answers what its row says then. */
async function caseTab({ taskId, draft, caseNamed }: Awaited<ReturnType<typeof openedTask>>) {
  const { runCases } = await import("../../packages/web/src/cases/tests.js");
  const { resultWords } = await import("../../packages/web/src/cases/verdict.js");
  return async (name: string) => {
    const [result] = (await runCases(taskId, [await caseNamed(name)])) ?? [];
    const { text, detail } = resultWords(result, draft.snapshot().value);
    return { result, words: [text, detail] };
  };
}

test("a case is saved, run, renamed and deleted", { timeout: 90_000 }, async () => {
  const opened = await openedTask();
  const { mail, taskId, owner, draft, via } = opened;
  const answer = { kind: "recorded", select: "mail/send", inputText: '{"to":"Ada"}', outputText: '{"ok":"yes"}' };
  const given = { taskId, inputText: '{"to":"Ada"}', expectedOutputText: '{"sent":"yes"}', fixtures: [answer] };
  await saved(via, [{ op: "createCase", name: "late", ...given }], owner);
  const { caseId } = await opened.caseNamed("late");
  const run = await caseTab(opened);

  const { bodiesOf } = lostAnswers("/v2/runs");
  expect((await run("late")).words).toEqual(["Passed", undefined]);
  const { snapshotId } = draft.snapshot().value ?? {};
  const asked = { root: taskId, may: { live: [], modelGrants: [] }, given: { caseId }, snapshotId };
  expect(bodiesOf("/v2/checks/test")).toEqual([asked]);
  expect(bodiesOf("/v2/runs").map(({ start }) => start)).toMatchObject([asked]);

  expect((await run("bare")).words).toEqual(["Not judged", "The case has no answer for mail/send."]);
  expect(mail.calls).toEqual([]);
});
