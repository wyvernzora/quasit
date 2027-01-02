import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { admittedLimits } from "../../../src/durable/admission/sizes.js";

it("a run may have a maxBytes of 64 MiB, and is refused for one more", () => {
  const most = 67_108_864;
  expect(admittedLimits({ maxBytes: most }).maxBytes).toBe(most);
  expect(() => admittedLimits({ maxBytes: most + 1 })).toThrow(
    expect.objectContaining({
      name: "QuasitError",
      code: codes.invalid,
      message: "The limit maxBytes is 67108865. A durable run can have at most 67108864",
    }),
  );
});
