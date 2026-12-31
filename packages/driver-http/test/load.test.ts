import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";

import { secretsOf } from "../../connections/test/secrets.js";

const drivers = { http: httpConnection };

const valid = {
  "tickets-api": {
    driver: "http",
    baseUrl: "https://tickets.internal.example/api",
    auth: { header: "Authorization", secret: "tickets-token" },
  },
  policy_v2: { driver: "http", baseUrl: "https://policy.internal.example" },
};

it("loads each HTTP connection as a source with one request tool and no network access", async () => {
  const { sources, close } = connectionsOf(valid, secretsOf({ "tickets-token": "Bearer t0ken" }), drivers);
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
    { t: { driver: "http", baseUrl: "https://t.example", auth: { header: "K", secret: "a", v: "x" } } },
    "Unknown field in /t/auth",
  ],
  [
    "a header the tool sets",
    {
      t: { driver: "http", baseUrl: "https://t.example", auth: { header: "Content-Type", secret: "a" } },
    },
    "/t/auth/header",
  ],
  [
    "the host as the header of a credential over HTTP",
    { t: { driver: "http", baseUrl: "http://t.example", auth: { header: "Host", secret: "a" } } },
    "Invalid header name at /t/auth/header",
  ],
  [
    "the host as the header of a credential over HTTPS",
    { t: { driver: "http", baseUrl: "https://t.example", auth: { header: "Host", secret: "a" } } },
    "Invalid header name at /t/auth/header",
  ],
  ["a non-URL base", { t: { driver: "http", baseUrl: "tickets" } }, "/t/baseUrl"],
  ["a base with credentials", { t: { driver: "http", baseUrl: "https://u:p@t.example" } }, "/t/baseUrl"],
  ["a base with a query", { t: { driver: "http", baseUrl: "https://t.example/?a=1" } }, "/t/baseUrl"],
  ["a non-HTTP base", { t: { driver: "http", baseUrl: "file:///etc" } }, "/t/baseUrl"],
])("rejects %s", (_, source, problem) => {
  expect(() => connectionsOf(source, secretsOf({ a: "x" }), drivers)).toThrow(problem);
});

it.each(["secret_missing", "secret_unreadable", "secrets_off"] as const)(
  "names the secret and connection but no value when the lookup answers %s",
  problem => {
    let message = "";
    try {
      connectionsOf(valid, secretsOf({ other: "Bearer t0ken" }, problem), drivers);
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("Secret tickets-token for connection tickets-api");
    expect(message).not.toContain("t0ken");
  },
);
