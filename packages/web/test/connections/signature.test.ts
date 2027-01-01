import { expect, test } from "vitest";

import { signature } from "../../src/connections/signature.js";

test("an object's properties are listed in order, `?` marking those not required", () => {
  expect(
    signature({
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "integer" } },
      required: ["query"],
    }),
  ).toBe("{ query: string; limit?: integer }");
});

test("20,000 nested arrays return a signature rather than throw", () => {
  let schema: object = { type: "string" };
  for (let level = 0; level < 20_000; level++) {
    schema = { type: "array", items: schema };
  }
  expect(signature(schema)).toBe("…[][][][]");
});
