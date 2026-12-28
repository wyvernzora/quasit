import { expect, test } from "vitest";

import { runSandbox } from "@quasit/driver-typescript";

import { executionBudget } from "../../src/sandbox/budget.js";

test("worker initialization consumes wall time and guest accounting begins at acknowledgement", () => {
  let active = 120;
  const budget = executionBudget(1000, 20, () => active);
  expect(budget.exceeded(120)).toBeUndefined();
  budget.startGuest();
  active += 19;
  expect(budget.exceeded(500)).toBeUndefined();
  active++;
  expect(budget.exceeded(501)).toBe("cpu");
  const stillStarting = executionBudget(100, 20, () => active);
  expect(stillStarting.exceeded(100)).toBe("timeout");
});

test("the CPU limit covers top-level module evaluation before the default export runs", async () => {
  const result = runSandbox({
    source: "while (true) {} export default x => x",
    input: {},
    limits: { cpuMs: 20, timeoutMs: 3000 },
  });
  await expect(result).rejects.toMatchObject({ code: "cpu" });
});
