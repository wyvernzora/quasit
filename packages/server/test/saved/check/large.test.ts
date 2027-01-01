import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import type { TaskPreparer } from "../../../dist/saved/prepare/worker/preparer.js";
import { SavedChecker } from "../../../src/saved/check/checker.js";
import { contextIdOf } from "../../../src/saved/check/context.js";
import { CheckGrant } from "../../../src/saved/check/grant.js";
import type { CheckJob } from "../../../src/saved/check/job.js";
import { storedCalls } from "../../../src/saved/check/read/selection.js";
import { isClean, type CheckResult } from "../../../src/saved/check/result.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { preparer } from "../../support/processes.js";
import { reportOf } from "../../support/saved/reports.js";
import { answering, plainContext } from "../../support/saved/stored-checks.js";
import { selection } from "../../support/saved/selections.js";

// Each has to end within the time of one check. To make the tasks takes a while too.
vi.setConfig({ testTimeout: 120_000 });

/** Far less than any of these checks computes, and far more than a busy machine keeps a thread waiting. */
const longestPause = 500;

const nameOf = (index: number) => "t" + String(index);
const listOf = <Item>(length: number, itemOf: (index: number) => Item) =>
  Array.from({ length: Math.max(length, 0) }, (_, index) => itemOf(index));

/** What the server would read of these tasks, by which columns a statement asks for. */
function readsOf({ subject, tasks }: CheckJob): Queryable {
  const bytesOf = new Map(tasks.map(record => [record.id, record]));
  const stored = subject.tasks.map(({ id: taskId, version, abi, product: digest }) => {
    const { authored = new Uint8Array(), product = null, diagnostic = null } = bytesOf.get(taskId) ?? {};
    const outcomeBytes = (product?.length ?? 0) + (diagnostic?.length ?? 0);
    return {
      version,
      sizes: { version, bytes: authored.length },
      contents: { version, authored },
      outcomeSizes: { version, abi, product: digest, bytes: outcomeBytes },
      outcomes: { version, abi, product, diagnostic },
    };
  });
  const byVersion = new Map<unknown, (typeof stored)[number]>(stored.map(one => [one.version, one]));
  const columnsOf = (text: string) => {
    if (text.includes("quasit_task_outcome")) {
      return text.includes("octet_length") ? "outcomeSizes" : "outcomes";
    }
    return text.includes("octet_length") ? "sizes" : "contents";
  };
  return {
    query: (text, [versions] = []) => {
      const rows = (versions as unknown[]).flatMap(version => byVersion.get(version)?.[columnsOf(text)] ?? []);
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
}

/**
 * The result of a real process, for a selection that the server reads and sends it. All the while this thread had to
 * stay free.
 */
async function checkedAside(tasks: TaskPreparer, job: CheckJob): Promise<CheckResult> {
  const reads = readsOf(job);
  const checker = new SavedChecker({ reads, contracts: answering(), check: tasks.check.bind(tasks) });
  const selected = { ...job.subject, contextId: contextIdOf(plainContext) };
  const delay = monitorEventLoopDelay({ resolution: 5 });
  delay.enable();
  // It counts nothing before its first turn.
  await sleep(50);
  const grant = await CheckGrant.forActor(selected, "someone", () => Promise.resolve(true));
  if (!grant) {
    throw new Error("Not granted");
  }
  const result = await checker.check(grant.withCalls(await storedCalls(reads, grant)), plainContext);
  await sleep(50);
  delay.disable();
  expect(delay.count).toBeGreaterThan(5);
  expect(delay.max / 1e6).toBeLessThan(longestPause);
  return result;
}

it("60 MiB of source reach the process without holding up the server", async () => {
  const source = "export default () => ({});\n" + "// a comment\n".repeat(24_500);
  const job = selection({ tasks: Object.fromEntries(listOf(200, index => [nameOf(index), { source }])) });
  expect(job.tasks.reduce((sum, { authored }) => sum + authored.length, 0)).toBeGreaterThan(60 * 1024 * 1024);
  expect(isClean(reportOf(await checkedAside(preparer(), job)))).toBe(true);
});
