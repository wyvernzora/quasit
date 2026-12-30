import { expect, it, onTestFinished } from "vitest";

import type { ConnectionDriver, Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

import { connectionHolder } from "../../src/connections/holder.js";
import { connectionIdentity } from "../../src/connections/identity.js";
import { connectionDrivers } from "../../src/server/drivers.js";

const auth = { header: "Authorization", secret: "tickets-token" };
const entry = { driver: "http", baseUrl: "http://127.0.0.1:9/tickets", auth };
const deployed = { tasks: new Map(), mounts: [] };
const none = new Map<string, string>();

/** A holder of `tickets` as its entry is, whose secrets a test can change. */
function holding(given: JsonObject = entry) {
  const values = new Map([
    ["tickets-token", "Bearer made-up-1"],
    ["other-token", "Bearer made-up-1"],
  ]);
  const secrets: Secrets = name => {
    const value = values.get(name);
    return value === undefined ? "secret_missing" : { value };
  };
  const holder = connectionHolder(secrets);
  const apply = (next: JsonObject) => holder.apply({ tickets: next }, deployed);
  apply(given);
  return { holder, apply, values };
}

it("a connection's identity is a digest that has no order of keys", () => {
  const { holder } = holding();
  const identity = holder.identity("tickets");
  expect(identity).toMatch(/^[0-9a-f]{64}$/);
  const reordered = { auth: { secret: auth.secret, header: auth.header }, baseUrl: entry.baseUrl, driver: "http" };
  expect(holding(reordered).holder.identity("tickets")).toBe(identity);
});

it.each<[string, JsonObject]>([
  ["URL", { ...entry, baseUrl: "http://127.0.0.1:9/other" }],
  ["spelling of the URL", { ...entry, baseUrl: "http://127.0.0.1:9/tickets/" }],
  ["header", { ...entry, auth: { ...auth, header: "X-Token" } }],
  ["name of the secret, though its value is the same", { ...entry, auth: { ...auth, secret: "other-token" } }],
  ["credential, by having none", { driver: "http", baseUrl: entry.baseUrl }],
  ["driver", { driver: "mcp", url: entry.baseUrl, auth }],
])("a connection is another by its %s", (_, changed) => {
  const { holder, apply } = holding();
  const before = holder.identity("tickets");
  apply(changed);
  expect(holder.identity("tickets")).toMatch(/^[0-9a-f]{64}$/);
  expect(holder.identity("tickets")).not.toBe(before);
});

it("a connection is another by its name", () => {
  expect(connectionIdentity("orders", entry)).not.toBe(connectionIdentity("tickets", entry));
});

it("a secret's new value leaves the identity, and makes what a lease holds no longer current", () => {
  const { holder, apply, values } = holding();
  const lease = holder.acquire();
  expect(lease.isCurrent("tickets")).toBe(true);
  values.set("tickets-token", "Bearer made-up-2");
  apply(entry);
  expect(holder.identity("tickets")).toBe(lease.identity("tickets"));
  expect(lease.isCurrent("tickets")).toBe(false);
  expect(holder.acquire().isCurrent("tickets")).toBe(true);
});

it("a lease keeps the identity it was taken with, and an unchanged entry stays current", () => {
  const { holder, apply } = holding();
  const lease = holder.acquire();
  const before = holder.identity("tickets");
  apply({ ...entry });
  expect(lease.isCurrent("tickets")).toBe(true);
  apply({ ...entry, baseUrl: "http://127.0.0.1:9/other" });
  expect(lease.identity("tickets")).toBe(before);
  expect(lease.isCurrent("tickets")).toBe(false);
});

it("a connection keeps its identity when the entry it was applied from changes and is not applied again", () => {
  const supplied = { ...entry };
  const { holder } = holding(supplied);
  const before = holder.acquire();
  const identity = connectionIdentity("tickets", entry);
  supplied.baseUrl = "http://127.0.0.1:9/other";
  expect(before.identity("tickets")).toBe(identity);
  expect(holder.acquire().identity("tickets")).toBe(identity);
  expect(holder.identity("tickets")).toBe(identity);
});

/** Until the test finishes, connections are built by a driver whose sources note the URL that each was built for. */
function notingLists() {
  const { http } = connectionDrivers;
  const listed: unknown[] = [];
  const driver: ConnectionDriver = (name, { baseUrl }) => ({
    source: { name, list: () => Promise.resolve(listed.push(baseUrl)).then(() => []) },
    close: () => Promise.resolve(),
  });
  Object.assign(connectionDrivers, { http: driver });
  onTestFinished(() => {
    Object.assign(connectionDrivers, { http });
  });
  return listed;
}

it("an entry whose URL is changed in place and applied again as a copy is built again", async () => {
  const listed = notingLists();
  const supplied = { ...entry };
  const { holder, apply } = holding(supplied);
  const before = holder.acquire();
  supplied.baseUrl = "http://127.0.0.1:9/other";
  apply({ ...supplied });
  const after = holder.acquire();
  await after.sources[0]?.list(new AbortController().signal);
  expect(listed).toEqual(["http://127.0.0.1:9/other"]);
  expect(before.isCurrent("tickets")).toBe(false);
  const fresh = holding({ ...supplied }).holder.identity("tickets");
  expect(holder.identity("tickets")).toBe(fresh);
  expect(after.identity("tickets")).toBe(fresh);
  expect(before.identity("tickets")).toBe(connectionIdentity("tickets", entry));
});

it("an entry whose secret's name is changed in place and applied again as a copy is built again", () => {
  const supplied = { ...entry, auth: { ...auth } };
  const { holder, apply } = holding(supplied);
  const before = holder.acquire();
  supplied.auth.secret = "other-token";
  apply(structuredClone(supplied));
  expect(before.isCurrent("tickets")).toBe(false);
  expect(holder.identity("tickets")).toBe(connectionIdentity("tickets", supplied));
});

it("an edit that is only checked changes nothing", () => {
  const { holder } = holding();
  const lease = holder.acquire();
  const before = holder.identity("tickets");
  holder.problems({ tickets: { ...entry, baseUrl: "http://127.0.0.1:9/other" } }, deployed, none);
  expect(holder.identity("tickets")).toBe(before);
  expect(lease.isCurrent("tickets")).toBe(true);
});

it("a connection that is missing or broken has no identity and is not current", () => {
  const { holder, apply, values } = holding();
  const lease = holder.acquire();
  expect(holder.identity("other")).toBeNull();
  expect(lease.isCurrent("other")).toBe(false);
  values.delete("tickets-token");
  apply(entry);
  expect(holder.identity("tickets")).toBeNull();
  expect(lease.isCurrent("tickets")).toBe(false);
  expect(holder.acquire().isCurrent("tickets")).toBe(false);
});

it.each<[string, JsonObject]>([
  ["of another driver", { ...entry, driver: "ftp" }],
  ["without a URL", { driver: "http" }],
  ["with another driver's URL", { driver: "mcp", baseUrl: entry.baseUrl }],
  ["with half a credential", { ...entry, auth: { header: "Authorization" } }],
  ["with a credential that is none", { ...entry, auth: null }],
])("an entry %s has no identity", (_, malformed) => {
  expect(connectionIdentity("tickets", malformed)).toBeNull();
});
