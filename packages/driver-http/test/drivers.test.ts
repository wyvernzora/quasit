import { expect, it } from "vitest";

import { loadConnections } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";

it.each([
  [
    "an HTTP entry that also says type",
    "t: { driver: http, type: http, baseUrl: 'https://t.example' }",
    "field /t/type",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => loadConnections(source, {}, { http: httpConnection })).toThrow(problem);
});
