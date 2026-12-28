import { expect, it } from "vitest";

import { connectionsOf } from "@quasit/connections";

import { closed, echoDriver, quietDriver } from "./support/fake-drivers.js";
import { secretsOf } from "./secrets.js";

it("builds an entry with a driver the caller registers", async () => {
  const source = {
    "tickets-api": { driver: "quiet", baseUrl: "https://t.example" },
    mirror: { driver: "echo", tools: ["ping", "pong"] },
  };
  const { sources, close } = connectionsOf(source, secretsOf({ "echo-prefix": ">" }), {
    quiet: quietDriver,
    echo: echoDriver,
  });
  expect(sources.map(source => source.name)).toEqual(["tickets-api", "mirror"]);
  const tools = await sources[1]?.list(AbortSignal.abort());
  expect(tools?.map(tool => [tool.contract.name, tool.contract.description, tool.driver])).toEqual([
    ["mirror/ping", "/mirror", "echo"],
    ["mirror/pong", "/mirror", "echo"],
  ]);
  await expect(tools?.[0]?.execute({ a: 1 }, AbortSignal.abort())).resolves.toEqual({ input: { a: 1 }, prefix: ">" });
  await close();
  expect(closed).toEqual(["mirror"]);
});

it.each([
  ["an unregistered driver", { policy: { driver: "grpc", url: "https://p.example/mcp" } }],
  ["a driver that is not text", { policy: { driver: 7, url: "https://p.example/mcp" } }],
  ["no driver", { policy: { url: "https://p.example/mcp" } }],
  ["an inherited property name", { policy: { driver: "toString" } }],
])("names the registered drivers in order for %s", (_, source) => {
  expect(() => connectionsOf(source, secretsOf({}), { quiet: quietDriver, echo: echoDriver })).toThrow(
    new Error("Expected quiet or echo at /policy/driver"),
  );
});

it("does not match a numeric driver to a driver registered under the same digits", () => {
  expect(() => connectionsOf({ policy: { driver: 7 } }, secretsOf({}), { 7: echoDriver })).toThrow(
    new Error("Expected 7 at /policy/driver"),
  );
});

it.each([
  [
    "an entry that says type instead of driver",
    { policy: { type: "echo", url: "https://p.example/mcp" } },
    "at /policy/driver",
  ],
])("rejects %s", (_, source, problem) => {
  expect(() => connectionsOf(source, secretsOf({}), { echo: echoDriver })).toThrow(problem);
});
