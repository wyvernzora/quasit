import { expect, test } from "vitest";

import { dialogWords, publishedText } from "../../../src/review/flight/words.js";

test("the toast counts the files and names the workflows, or says it is the live version for none or no more", () => {
  expect(publishedText("abcdef0123", 1, ["a", "b"], true)).toBe(
    "Published abcdef0: 1 file. It is the live version now for a, b.",
  );
  expect(publishedText("abcdef0123", 2, [], true)).toBe("Published abcdef0: 2 files. It is the live version now.");
  expect(publishedText("abcdef0123", 2, ["a"], false)).toBe(
    "Published abcdef0: 2 files. Another commit was deployed since.",
  );
});

test("the dialog says what runs, what is not confirmed or not known of a publish, and what could not be read", () => {
  const press = () => undefined;
  const said = [
    { kind: "publishing" } as const,
    { kind: "rebasing" } as const,
    { kind: "unconfirmed", reading: false, again: press, close: press } as const,
    { kind: "moved", close: press } as const,
    { kind: "unread", known: "K.", what: "The draft", error: "E", reading: false, again: press } as const,
  ]
    .map(dialogWords)
    .map(({ title, body }) => [title, body].filter(Boolean).join(" "));
  expect(said).toEqual([
    "Publishing… The server checks the draft first.",
    "Rebasing…",
    "The server did not confirm the publish. The draft is not published so far; the server may still be working on it.",
    "The server did not confirm the publish, and the draft has changed since. Whether it was published is not known " +
      "here; the task’s History lists what was.",
    "K. The draft could not be read: E",
  ]);
});
