import { expect, it, vi } from "vitest";

import { TokenCheck } from "../../../src/saved/input/token-check.js";

const overflow = vi.hoisted(() => new RangeError("Maximum call stack size exceeded"));

vi.mock("stream-json/core/parser.js", () => ({
  jsonParser: () => () => {
    throw overflow;
  },
}));

it("a failure of the host in the tokenizer is not told as a fault of the text", () => {
  expect(() => {
    new TokenCheck({ depth: 1, values: 1 }).write("{}");
  }).toThrow(overflow);
});
