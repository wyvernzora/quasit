import { expect, test, vi } from "vitest";

import { filesOnce } from "../../../src/task/history/commit-files.js";

test("each commit's files are read once, and a failed read is read again when asked", async () => {
  let fail = true;
  const read = vi.fn((commit: string) =>
    fail && commit === "b" ? Promise.reject(new Error("down")) : Promise.resolve({ [commit]: "text" }),
  );
  const { filesOf: files } = filesOnce(read);
  await expect(files("a")).resolves.toEqual({ a: "text" });
  await files("a");
  await expect(files("b")).rejects.toThrow("down");
  fail = false;
  await expect(files("b")).resolves.toEqual({ b: "text" });
  await files("b");
  await files("a");
  expect(read.mock.calls).toEqual([["a"], ["b"], ["b"]]);
});

test("two reads of one commit in flight at once share one request", async () => {
  const read = vi.fn((commit: string) => Promise.resolve({ [commit]: "text" }));
  const { filesOf: files } = filesOnce(read);
  await Promise.all([files("a"), files("a")]);
  expect(read.mock.calls).toEqual([["a"]]);
});

test("once forgotten a commit's files are read again", async () => {
  const read = vi.fn((commit: string) => Promise.resolve({ [commit]: "text" }));
  const { filesOf, forget } = filesOnce(read);
  await filesOf("__proto__");
  await filesOf("__proto__");
  forget();
  await filesOf("__proto__");
  expect(read.mock.calls).toEqual([["__proto__"], ["__proto__"]]);
});
