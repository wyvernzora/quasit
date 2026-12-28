import { expect, test, vi } from "vitest";

import { runSandbox } from "@quasit/driver-typescript";

const sample = vi.hoisted(() => vi.fn<(active: number) => void>());

vi.mock(import("node:worker_threads"), async importOriginal => {
  const threads = await importOriginal();
  class MeteredWorker extends threads.Worker {
    constructor(...args: ConstructorParameters<typeof threads.Worker>) {
      super(...args);
      // Keep the actual worker, VM and message protocol. Simulate a slow
      // startup before the parent handles readiness, regardless of host speed.
      let active = 0;
      this.once("message", (message: unknown) => {
        if (message === "ready") {
          active = 120;
        }
      });
      this.performance.eventLoopUtilization = () => {
        sample(active);
        return { active, idle: 0, utilization: 1 };
      };
    }
  }
  return { ...threads, Worker: MeteredWorker };
});

test("runSandbox excludes worker startup from the guest active budget", async () => {
  const result = runSandbox({ source: "export default x => x", input: 42, limits: { cpuMs: 20 } });
  await expect(result).resolves.toBe(42);
  expect(sample).toHaveBeenCalledWith(120);
});
