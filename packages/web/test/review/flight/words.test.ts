import { expect, test } from "vitest";

import { dialogWords, publishedText } from "../../../src/review/flight/words.js";

test("the toast counts the files and names the workflows, or says it is the live version for none", () => {
  expect(publishedText("abcdef0123", 1, ["a", "b"])).toBe(
    "Published abcdef0: 1 file. It is the live version now for a, b.",
  );
  expect(publishedText("abcdef0123", 2, [])).toBe("Published abcdef0: 2 files. It is the live version now.");
});

test("the dialog says that a publish runs, that it is not confirmed, or that nothing is known of it", () => {
  const open = { reading: false, again: () => undefined };
  const said = [
    { kind: "publishing" } as const,
    { kind: "unconfirmed", ...open } as const,
    { kind: "unknown", ...open } as const,
  ]
    .map(dialogWords)
    .map(({ title, body }) => [title, body].filter(Boolean).join(" "));
  expect(said).toEqual([
    "Publishing… The server checks the draft first.",
    "The server did not confirm the publish. The draft is not published so far; the server may still be working on it.",
    "The server did not answer, so it is not known whether the draft was published.",
  ]);
});
