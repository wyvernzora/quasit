import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";

const drivers = { http: httpConnection };

const valid = {
  "tickets-api": {
    driver: "http",
    baseUrl: "https://tickets.internal.example/api",
    auth: { header: "Authorization", secret: "QUASIT_SECRET_TICKETS_TOKEN" },
  },
  policy_v2: { driver: "http", baseUrl: "https://policy.internal.example" },
};

it("loads each HTTP connection as a source with one request tool and no network access", async () => {
  const { sources, close } = connectionsOf(valid, { QUASIT_SECRET_TICKETS_TOKEN: "Bearer t0ken" }, drivers);
  expect(sources.map(source => source.name)).toEqual(["tickets-api", "policy_v2"]);
  const listed = await Promise.all(sources.map(source => source.list(AbortSignal.abort())));
  expect(listed.map(tools => tools.map(tool => [tool.contract.name, tool.driver, tool.schemaTier]))).toEqual([
    [["tickets-api/request", "http", undefined]],
    [["policy_v2/request", "http", undefined]],
  ]);
  await expect(close()).resolves.toBeUndefined();
});

it.each([
  [
    "an unknown key",
    { "tickets-api": { driver: "http", baseUrl: "https://t.example", retries: 2 } },
    "Unknown field in /tickets-api",
  ],
  [
    "an unknown auth key",
    { t: { driver: "http", baseUrl: "https://t.example", auth: { header: "K", secret: "QUASIT_SECRET_A", v: "x" } } },
    "Unknown field in /t/auth",
  ],
  [
    "a header the tool sets",
    {
      t: { driver: "http", baseUrl: "https://t.example", auth: { header: "Content-Type", secret: "QUASIT_SECRET_A" } },
    },
    "/t/auth/header",
  ],
  ["a non-URL base", { t: { driver: "http", baseUrl: "tickets" } }, "/t/baseUrl"],
  ["a base with credentials", { t: { driver: "http", baseUrl: "https://u:p@t.example" } }, "/t/baseUrl"],
  ["a base with a query", { t: { driver: "http", baseUrl: "https://t.example/?a=1" } }, "/t/baseUrl"],
  ["a non-HTTP base", { t: { driver: "http", baseUrl: "file:///etc" } }, "/t/baseUrl"],
])("rejects %s", (_, source, problem) => {
  expect(() => connectionsOf(source, { QUASIT_SECRET_A: "x" }, drivers)).toThrow(problem);
});

it.each([
  ["missing", {}],
  ["empty", { QUASIT_SECRET_TICKETS_TOKEN: "" }],
  ["inherited", Object.create({ QUASIT_SECRET_TICKETS_TOKEN: "Bearer inherited" }) as Record<string, string>],
  ["not a header value", { QUASIT_SECRET_TICKETS_TOKEN: "Bearer t0ken\r\nX-Injected: 1" }],
])("names the variable and connection but no value when the secret is %s", (_, env) => {
  let message = "";
  try {
    connectionsOf(valid, env, drivers);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain("QUASIT_SECRET_TICKETS_TOKEN");
  expect(message).toContain("tickets-api");
  for (const fragment of ["t0ken", "inherited", "Injected"]) expect(message).not.toContain(fragment);
});
