import { expect, test } from "vitest";

import type { Secrets } from "@quasit/connections";

import { buildSlot } from "../../src/connections/slot.js";

test("a connection is built from one lookup of its secret, the answer it records", () => {
  const asked: string[] = [];
  const secrets: Secrets = name => {
    asked.push(name);
    return { value: "Bearer made-up-" + String(asked.length) };
  };
  const auth = { header: "Authorization", secret: "tickets-token" };
  const slot = buildSlot("tickets-api", { driver: "http", baseUrl: "http://127.0.0.1:9", auth }, secrets);
  expect(asked).toEqual(["tickets-token"]);
  expect([...slot.read]).toEqual([["tickets-token", { value: "Bearer made-up-1" }]]);
});
