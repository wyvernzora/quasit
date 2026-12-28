import { expect, test } from "vitest";

import { ApiError } from "../../../src/api/client.js";
import { pairFiles, unloadableText } from "../../../src/task/history/commit-pair.js";

const commit = "c".repeat(40);
const base = "b".repeat(40);
const refused = (bad: string) => (name: string) =>
  name === bad
    ? Promise.reject(new ApiError(400, "invalid", "tasks/x/task.yaml: bad"))
    : Promise.resolve({ [name]: "" });

test("both commits' files are read, the base's absent when there is none", async () => {
  await expect(pairFiles(refused(""), commit, base)).resolves.toEqual({ files: [{ [base]: "" }, { [commit]: "" }] });
  await expect(pairFiles(refused(""), commit, null)).resolves.toEqual({ files: [undefined, { [commit]: "" }] });
});

test("a commit whose workspace the server refuses is named, the one in view or the one it is compared with", async () => {
  const message = "tasks/x/task.yaml: bad";
  await expect(pairFiles(refused(commit), commit, base)).resolves.toEqual({ unloadable: "commit", message });
  await expect(pairFiles(refused(base), commit, base)).resolves.toEqual({ unloadable: "base", message });
});

test("any other failure fails the read, to be tried again", async () => {
  const down = () => Promise.reject(new ApiError(503, "unavailable", undefined));
  await expect(pairFiles(down, commit, base)).rejects.toThrow("unavailable");
});

test("the sentence names the commit whose workspace does not load, with the server's message", () => {
  expect(unloadableText({ unloadable: "commit", message: "bad" }, commit, base)).toBe(
    "The workspace at ccccccc, the commit in view, does not load: bad",
  );
  expect(unloadableText({ unloadable: "base", message: "bad" }, commit, base)).toBe(
    "The workspace at bbbbbbb, the commit before this one that it is compared with, does not load: bad",
  );
});
