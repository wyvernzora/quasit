import { createRequire } from "node:module";
import { resolve } from "node:path";

import { expect, test } from "vitest";

import { createRuntime, codes } from "@quasit/runtime";

test("the workspace exposes the built runtime directly", async () => {
  const require = createRequire(import.meta.url);
  expect(require.resolve("@quasit/runtime")).toBe(resolve("packages/runtime/dist/index.js"));
  await expect(createRuntime({ models: [] })).rejects.toMatchObject({ code: codes.invalid });
});
