import { expect, it } from "vitest";

import { inferenceOptions } from "../../src/engine/inference-options.js";

it("lifts each ceiling of the driver to the largest that it takes, so that only the limits of a run bind", () => {
  const largest = 2 ** 31 - 1;
  expect(inferenceOptions(undefined)).toEqual({
    limits: { timeoutMs: largest, maxTurns: largest, maxToolCalls: largest },
  });
});
