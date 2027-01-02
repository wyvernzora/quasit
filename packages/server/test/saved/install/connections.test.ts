import { expect, it, onTestFinished } from "vitest";

import type { SavedConnection } from "../../../src/saved/activate/settings/form.js";
import { usedIdentity } from "../../../src/saved/admit/access.js";
import { LiveConnections } from "../../../src/saved/install/connections.js";
import { id } from "../../support/saved/saving.js";

const auth = { header: "authorization", secret: "token", account: "the team" };
const mail: SavedConnection = {
  ...{ id: id("c1"), name: "mail", driver: "http", address: "https://mail.example.test/" },
  ...{ auth, tools: ["send"] },
};

it("an installed connection is another one only if it leads elsewhere or is of another account", () => {
  const connections = new LiveConnections();
  onTestFinished(() => connections.close());
  const identityOf = (changed: Partial<SavedConnection> = {}) => {
    connections.install({ ...mail, ...changed }, () => ({ value: "one" }));
    const lease = connections.lease([mail.id]);
    lease.release();
    return lease.identity(mail.id);
  };
  const first = usedIdentity(mail);
  expect([
    identityOf(),
    identityOf({ name: "post" }),
    identityOf({ tools: "all" }),
    identityOf({ auth: { ...auth, secret: "other" } }),
  ]).toEqual([first, first, first, first]);
  const others = [
    identityOf({ auth: { ...auth, account: "another team" } }),
    identityOf({ auth: { ...auth, header: "x-token" } }),
    identityOf({ auth: null }),
    identityOf({ address: "https://other.example.test/" }),
  ];
  expect(new Set([first, ...others]).size).toBe(5);
});

it("a connection whose secret has a new value is built again, and leads to the same account", () => {
  const connections = new LiveConnections();
  onTestFinished(() => connections.close());
  const install = (value: string) => connections.install(mail, () => ({ value }));
  install("one");
  const lease = connections.lease([mail.id]);
  install("one");
  expect(lease.isCurrent(mail.id)).toBe(true);
  install("two");
  expect(lease.isCurrent(mail.id)).toBe(false);
  expect(connections.lease([mail.id]).identity(mail.id)).toBe(lease.identity(mail.id));
});
