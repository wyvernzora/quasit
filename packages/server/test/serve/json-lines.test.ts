import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import { jsonLines } from "../../src/serve/json-lines.js";

const broken = new Error("write EPIPE");

test.each([
  [
    "throws",
    () => {
      throw broken;
    },
  ],
  ["rejects", () => Promise.reject(broken)],
])("a line that cannot be written is dropped, where the writer %s", async (_, log) => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", unhandled);
  });
  jsonLines(log)({ msg: "ready" });
  await setImmediate();
  expect(unhandled).not.toHaveBeenCalled();
});
