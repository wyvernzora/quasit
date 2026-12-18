import { createRequire } from "node:module";
import { resolve } from "node:path";

import { expect, test } from "vitest";

test.each([
  ["packages/client", "protocol"],
  ["packages/runtime", "protocol"],
  ["packages/worker", "runtime"],
  ["packages/worker", "protocol"],
  ["integrations/n8n", "client"],
])("%s resolves the local %s build", (consumer, dependency) => {
  const require = createRequire(resolve(consumer, "package.json"));
  const entry = require.resolve(`@quasit/${dependency}`);
  expect(entry).toBe(resolve("packages", dependency, "dist/index.js"));
});
