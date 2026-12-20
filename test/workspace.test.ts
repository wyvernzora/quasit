import { createRequire } from "node:module";
import { resolve } from "node:path";

import { expect, test } from "vitest";

import { createRuntime, codes } from "@quasit/driver-inference";

test("the workspace exposes the built runtime directly", async () => {
  const require = createRequire(import.meta.url);
  expect(require.resolve("@quasit/driver-inference")).toBe(resolve("packages/driver-inference/dist/index.js"));
  await expect(createRuntime({ models: [] })).rejects.toMatchObject({ code: codes.invalid });
});
