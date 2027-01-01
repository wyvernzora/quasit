import { Worker } from "node:worker_threads";

import { expect, test, vi } from "vitest";

import { codes, type TaskDriver } from "@quasit/core";
import { createTypeScriptDriver, runSandbox } from "@quasit/driver-typescript";

import { evaluatorFor } from "../support/evaluation.js";
import { task } from "../support/tasks.js";

// The workers stay real. The spy only counts them.
vi.mock(import("node:worker_threads"), { spy: true });

const historical = Date.parse("2001-02-03T04:05:06.789Z");
/** The last whole millisecond whose nanoseconds fit in 64 unsigned bits. */
const latest = 18_446_744_073_709;

function driverAt(startedAt: number): TaskDriver {
  const driver = createTypeScriptDriver();
  return {
    ...driver,
    open: (artifact, bound, invocation) => driver.open(artifact, bound, { ...invocation, startedAt }),
  };
}

test("uses the supplied instant even when it is zero", async () => {
  const root = task("root", "export default () => ({ now: Date.now() })");
  const runAt = (startedAt: number) => evaluatorFor([root], [], driverAt(startedAt)).evaluate("root", {});
  for (const instant of [0, latest]) {
    await expect(runAt(instant)).resolves.toEqual({ now: instant });
  }
  expect(Worker).toHaveBeenCalledTimes(2);
  for (const instant of [-1, 0.5, NaN, Infinity, latest + 1, null as unknown as number]) {
    await expect(runAt(instant), String(instant)).rejects.toMatchObject({ code: codes.invalid });
  }
  expect(Worker).toHaveBeenCalledTimes(2);
});

test("old guest time leaves the compute guard live", async () => {
  const result = runSandbox({
    source: "export default () => { const now = Date.now(); while (Date.now() === now) {} }",
    input: null,
    startedAt: historical,
    // Ends the worker with another code should neither limit stop it.
    signal: AbortSignal.timeout(4000),
    limits: { cpuMs: 50, timeoutMs: 3000 },
  });
  await expect(result).rejects.toMatchObject({ code: "cpu" });
});
