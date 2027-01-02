import { expect, it } from "vitest";

import { ListingError } from "@quasit/connections";
import type { HostTool, JsonObject } from "@quasit/core";

import { emptySettings, type SavedConnection } from "../../../src/saved/activate/settings/form.js";
import { usedIdentity } from "../../../src/saved/admit/access.js";
import { contextsOf } from "../../../src/server/saved/context.js";
import { InstalledContracts } from "../../../src/server/saved/contracts.js";
import { id } from "../../support/saved/saving.js";
import { heldSource } from "../../support/server/held-source.js";

const sendTaking = (input: JsonObject): HostTool => ({
  contract: { name: "c1/send", description: "", input, output: { type: "object" } },
  execute: () => Promise.reject(new Error("No check calls a tool")),
});

/** What holds the connection that is installed by then, which answers as `list` does. */
const holding = (connection: () => SavedConnection, list: () => Promise<readonly HostTool[]>) => () => ({
  ...{ sources: [{ name: "c1", list }], identity: () => usedIdentity(connection()) },
  ...{ using: {}, isCurrent: () => true, isReady: () => true },
  ...{ start: () => undefined, release: () => undefined },
});
const installed = (prepare: ReturnType<typeof holding>) => ({ prepare, gates: { isAbsent: () => false } });
const mail: SavedConnection = {
  ...{ id: id("c1"), name: "mail", driver: "mcp", address: "https://one.example.test/", auth: null, tools: "all" },
};

it("has another context once a connection tells other tools or leads elsewhere, and only then", async () => {
  let connection = mail;
  let tool = sendTaking({ type: "object", required: ["to"] });
  const prepare = holding(
    () => connection,
    () => Promise.resolve([tool]),
  );
  const contracts = new InstalledContracts(installed(prepare), () => undefined, new AbortController().signal);
  const { under } = contextsOf(contracts);
  const db = { query: () => Promise.resolve({ rows: [], rowCount: 0 }) };
  const contextOf = async () =>
    (await under(db, { ...emptySettings, connections: [connection] })).connections[0]?.contracts;
  const asked = async () => {
    await contracts.ask(connection.id, AbortSignal.timeout(5_000));
    return contextOf();
  };
  const unseen = await contextOf();
  const first = await asked();
  tool = sendTaking({ required: ["to"], type: "object" });
  expect(await asked()).toBe(first);
  tool = sendTaking({ type: "object", required: ["to", "subject"] });
  const other = await asked();
  connection = { ...connection, address: "https://other.example.test/" };
  expect(new Set([unseen, first, other]).size).toBe(3);
  expect(await contextOf(), "the tools of the server before are not its own").toBe(unseen);
});

it("tells that a connection failed in between, also once it answers again", async () => {
  let list = () => Promise.resolve([sendTaking({ type: "object" })]);
  const prepare = holding(
    () => mail,
    () => list(),
  );
  const contracts = new InstalledContracts(installed(prepare), () => undefined, new AbortController().signal);
  const asked = async () => {
    await contracts.ask(mail.id, AbortSignal.timeout(5_000));
    return contracts.answeringSince(mail);
  };
  const first = await asked();
  expect(first).toBeDefined();
  expect(await asked()).toBe(first);
  const well = list;
  list = () => Promise.reject(new Error("Not now"));
  expect(await asked()).toBeUndefined();
  list = well;
  expect([undefined, first]).not.toContain(await asked());
});

it("says nothing of whether a tool only reads in what checks go by", async () => {
  const { live, connection, source } = heldSource("c1");
  const contracts = new InstalledContracts(live, () => undefined, new AbortController().signal);
  const listed = async () => {
    await contracts.ask(connection.id, new AbortController().signal);
    return contracts.lastOf(connection);
  };
  const before = await listed();
  source.readOnly = true;
  const marked = await listed();
  expect([marked?.reading, marked?.generation]).toEqual([new Set(["find"]), before?.generation]);
  source.description = "Another";
  expect((await listed())?.generation).not.toBe(before?.generation);
});

type Source = ReturnType<typeof heldSource>["source"];
const fail = () => Promise.reject(new Error("fake secret"));
/** What keeps a connection from telling its tools, and why that is by the log, if it is told. */
const obstacles: [what: string, why: string | undefined, arrange: (source: Source) => unknown, signal?: AbortSignal][] =
  [
    ["fails", "unavailable", source => (source.before = fail)],
    ["is late", "timeout", source => (source.before = () => new Promise(() => undefined)), AbortSignal.timeout(1)],
    ["cannot be used", "unavailable", source => Object.assign(source, { isInstalled: false, isAbsent: true })],
    ["is not installed yet", undefined, source => (source.isInstalled = false)],
    ["is replaced meanwhile", undefined, source => (source.before = () => ((source.isSame = false), fail()))],
    ["is closed meanwhile", undefined, source => (source.before = () => ((source.isInstalled = false), fail()))],
    ["is asked by nobody any more", undefined, () => undefined, AbortSignal.abort()],
  ];
const lineOf = (code: string) => ({ level: "error", msg: "tools not listed", connectionId: "c1", code });

it.each(obstacles)("tells the log of a connection that %s: %s", async (_, why, arrange, signal) => {
  const { live, connection, source } = heldSource("c1");
  const log: unknown[] = [];
  const contracts = new InstalledContracts(live, entry => log.push(entry), new AbortController().signal);
  arrange(source);
  expect(await contracts.ask(connection.id, signal ?? new AbortController().signal)).toBe(why);
  expect(log).toEqual(why === undefined ? [] : [lineOf(why)]);
});

it("tells the log of a failure again only for another reason or once the connection had answered", async () => {
  const { live, connection, source } = heldSource("c1");
  const log: unknown[] = [];
  const contracts = new InstalledContracts(live, entry => log.push(entry), new AbortController().signal);
  const ask = () => contracts.ask(connection.id, new AbortController().signal);
  source.before = fail;
  await ask();
  await ask();
  expect(log).toEqual([lineOf("unavailable")]);
  source.before = () => Promise.reject(new ListingError("refused"));
  await ask();
  expect(log).toEqual([lineOf("unavailable"), lineOf("refused")]);
  source.before = () => Promise.resolve();
  await ask();
  source.before = () => Promise.reject(new ListingError("refused"));
  await ask();
  expect(log).toHaveLength(3);
});
