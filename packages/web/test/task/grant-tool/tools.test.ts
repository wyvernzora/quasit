import { expect, test, vi } from "vitest";

const answers: (() => Promise<unknown>)[] = [];
vi.mock("@quasit/api/internal", () => ({ listTools: () => answers.shift()?.() }));
const { readTools, toolList } = await import("../../../src/task/grant-tool/tools.js");

test("a read that is under way is told, without the failure before it, and is made once at a time", async () => {
  answers.push(
    () => Promise.reject(new Error("no answer")),
    () => Promise.resolve("the list"),
  );
  await readTools();
  expect(toolList.snapshot()).toEqual({ error: expect.any(String) as string });
  const reads = [readTools(), readTools()];
  expect(toolList.snapshot()).toEqual({ isReading: true });
  await Promise.all(reads);
  expect(toolList.snapshot()).toEqual({ value: "the list" });
});
