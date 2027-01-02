import { expect, it } from "vitest";

import { boundedMessage, maxMessage } from "../../../src/saved/prepare/diagnostic.js";

it("a message is cut at the most that one may have, and never inside of a pair of surrogates", () => {
  const most = "a".repeat(maxMessage);
  expect(boundedMessage(most)).toBe(most);
  const upToThePair = "a".repeat(maxMessage - 2);
  expect(boundedMessage(upToThePair + "😀b")).toBe(upToThePair + "…");
});
