import { expect, it, vi } from "vitest";

import { BodyReader } from "../../../src/saved/input/reader.js";
import { outcome, readParts } from "../../support/saved/body-streams.js";

vi.mock("stream-json/core/parser.js", () => ({
  jsonParser: () => () => ({ values: [{ name: "startObject" }, { name: "endObject" }] }),
}));

it("refuses a body whose tokens are not of the value that was built", async () => {
  expect(await outcome(readParts(new BodyReader(), ["[1,2]"]))).toBe("malformed");
});
