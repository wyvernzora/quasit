import { expect, onTestFinished, test, vi } from "vitest";

import { createTask } from "../../packages/server/test/support/durable/saves.js";
import { changed, published, saved } from "../../packages/server/test/support/saved/commands.js";
import { mailServer } from "../../packages/server/test/support/saved/run-host.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";
import type { Listed } from "../../packages/web/src/runs/reader.js";

import { openedConsole } from "./opened-console.js";

type Via = Awaited<ReturnType<typeof openedConsole>>["via"];

const source = `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => {
  await tools.send(input);
  return { told: true };
};
`;

/** Make the task `support/tell` live, which sends its input to the mail server. Answers its ID. */
async function liveTask(via: Via, address: string) {
  await changed(via, [{ op: "setConnection", name: "mail", driver: "mcp", address, auth: null, tools: "all" }]);
  const send = [{ alias: "send", select: "mail/send" }];
  const task = { ...createTask("support/tell", source, send), inputSchemaText: '{"type":"object"}' };
  const { tasks } = await saved(via, [task]);
  await published(via);
  return tasks[0]?.taskId ?? "";
}

/** What the console reads, sends and shows of runs. */
async function runScreens() {
  const { runAgain } = await import("../../packages/web/src/run/again.js");
  const { rerun, stopRun } = await import("../../packages/web/src/run/commands.js");
  const { ReadRunPage } = await import("../../packages/web/src/run/page.js");
  const { readRun } = await import("../../packages/web/src/run/read.js");
  const { sourceOf } = await import("../../packages/web/src/run/sources.js");
  const { RunReader } = await import("../../packages/web/src/runs/reader.js");
  const { RunTable } = await import("../../packages/web/src/runs/table.js");
  const { startRun } = await import("../../packages/web/src/saved/command.js");
  const { callsOf } = await import("../../packages/web/src/trace/saved-calls.js");
  const list = async () => {
    const { promise, resolve } = Promise.withResolvers<Listed>();
    const stop = new RunReader({}, resolve).follow(0);
    const { found } = await promise;
    stop();
    return textOf(markup(RunTable, { runs: found?.runs ?? [] }));
  };
  const page = async (runId: string, invocationId?: string) =>
    textOf(markup(ReadRunPage, { runId, told: await readRun(runId), invocationId, error: undefined }));
  const again = async (runId: string) => {
    const told = await readRun(runId);
    const { repeat } = told === "gone" ? {} : runAgain(told, callsOf(told.tree));
    return repeat && rerun(runId, repeat);
  };
  return { startRun, again, stopRun, list, page, sourceOf };
}

/** Until the text that `read` answers has this in it. */
const reads = (read: () => Promise<string>, text: string) =>
  vi.waitFor(
    async () => {
      expect(await read()).toContain(text);
    },
    { timeout: 20_000, interval: 100 },
  );

test("a run is started, listed and shown with its calls and code, and one that waits is stopped", async () => {
  const { via } = await openedConsole();
  const mail = await mailServer();
  const taskId = await liveTask(via, mail.url);
  const { startRun, again, stopRun, list, page, sourceOf } = await runScreens();

  const begun = await startRun("start", { kind: "task", taskId, input: { letter: "Hello" } });
  const first = begun?.state === "completed" ? begun.answer.result.runId : "";
  await reads(list, "Succeeded");
  expect(await list()).toContain(first.slice(0, 8));
  expect(await page(first)).toMatch(/started by hand.*"told": true/s);
  expect(await page(first, "0/0")).toMatch(/Input {\s+"letter": "Hello"\s+} Output {\s+"got": {\s+"letter": "Hello"/);
  // A page that is drawn without a browser follows nothing.
  onTestFinished(sourceOf(first, taskId).subscribe(() => undefined));
  await reads(() => page(first), "await tools.send(input);");
  await stopRun(first);
  expect(await page(first)).toContain("Too late: the run had ended before it could be stopped.");

  const arrived = Promise.withResolvers<undefined>();
  const letGo = Promise.withResolvers<undefined>();
  mail.meanwhile(() => {
    arrived.resolve(undefined);
    return letGo.promise;
  });
  const second = (await again(first)) ?? "";
  await arrived.promise;
  await stopRun(second);
  expect(await page(second)).toContain("The run is asked to stop.");
  await reads(list, "Cancelled");
  letGo.resolve(undefined);
  const stopped = await page(second, "0/0");
  expect(stopped).toContain("It is not known whether this call changed something outside of the run.");
  expect(stopped).not.toMatch(/asked to stop|Too late/);
  expect(mail.calls.map(({ input }) => input)).toEqual([{ letter: "Hello" }, { letter: "Hello" }]);
}, 90_000);
