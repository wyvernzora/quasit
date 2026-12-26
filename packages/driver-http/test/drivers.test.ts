import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";

it.each([
  [
    "an HTTP entry that also says type",
    { t: { driver: "http", type: "http", baseUrl: "https://t.example" } },
    "Unknown field in /t",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => connectionsOf(source, {}, { http: httpConnection })).toThrow(problem);
});
