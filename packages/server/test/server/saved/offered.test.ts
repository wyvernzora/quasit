import { expect, it, onTestFinished, vi } from "vitest";

import { connectionsOf } from "@quasit/connections";

import { secretsOf } from "../../../../connections/test/secrets.js";
import { serveMcp } from "../../../../driver-mcp/test/mcp-server.js";
import { guardedDrivers } from "../../../src/durable/discovery/sending/drivers.js";
import { InstalledContracts } from "../../../src/server/saved/contracts.js";
import { offeredTools } from "../../../src/server/saved/offered.js";
import { heldSource } from "../../support/server/held-source.js";

function offering(waitingMs?: number) {
  const one = heldSource("c1");
  const other = heldSource("c2");
  const prepare = (gates: readonly string[]) => one.live.prepare(gates) ?? other.live.prepare(gates);
  const contracts = new InstalledContracts({ ...one.live, prepare }, () => undefined, new AbortController().signal);
  const offered = offeredTools(() => Promise.resolve([one.connection, other.connection]), contracts, waitingMs);
  const states = async () => (await offered(new AbortController().signal)).connections.map(({ state }) => state);
  return { first: one.source, second: other.source, states };
}

it("asks a connection once for all who look at the same time", async () => {
  const { first, states } = offering();
  expect(await Promise.all([states(), states()])).toEqual(Array(2).fill(["listed", "listed"]));
  expect(first.asked).toHaveLength(1);
  await states();
  expect(first.asked).toHaveLength(2);
});

it("leaves the handshake with a slow server to a check when whoever looked goes away", async () => {
  const begun = Promise.withResolvers<undefined>();
  const onConnect = vi.fn(() => begun.promise);
  const { url } = await serveMcp([], { onConnect });
  const { sources, close } = connectionsOf({ c1: { driver: "mcp", url } }, secretsOf({}), guardedDrivers);
  onTestFinished(close);
  const { connection, live } = heldSource("c1", sources);
  const contracts = new InstalledContracts(live, () => undefined, new AbortController().signal);
  const leaving = new AbortController();
  const looked = offeredTools(() => Promise.resolve([connection]), contracts)(leaving.signal);
  await vi.waitFor(() => {
    expect(onConnect).toHaveBeenCalled();
  });
  const asked = { id: connection.id, destination: "", contracts: "" };
  const checked = contracts.connection(asked, new AbortController().signal);
  leaving.abort();
  await looked;
  begun.resolve(undefined);
  expect(await checked).toMatchObject({ state: "listed" });
  expect(onConnect).toHaveBeenCalledOnce();
});

it("tells the others while one is late", async () => {
  const { first, states } = offering(1);
  first.before = () => new Promise(() => undefined);
  expect(await states()).toEqual(["unknown", "listed"]);
  // The asking itself goes on for longer.
}, 5_000);

it("leaves out the tools of a connection that have no room beside those before it", async () => {
  const { first, second, states } = offering();
  first.description = "x".repeat(5 * 1024 * 1024);
  second.description = first.description;
  expect(await states()).toEqual(["listed", "unknown"]);
});
