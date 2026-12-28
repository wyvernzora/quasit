import { join } from "node:path";

import { describe, expect, it, onTestFinished, test, vi } from "vitest";

import { codes, type JsonObject, QuasitError } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { openServer, type Server } from "@quasit/server";

import { asAdmin, withPostgres } from "../../../../store-postgres/test/database.js";
import { apiServer } from "../../support/api-workspace.js";
import { connectionSettings, fakeInference, serverWorkspace, settingsFile } from "../../support/server-workspace.js";
import { triggerServer } from "../../support/trigger-workspace.js";

import { callTool, invocation, leaseFiles } from "./lease-workspace.js";

// Every call starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const refusedKey = "A lease key is not valid text: it holds a NUL or an unpaired surrogate.";

/** The same cases with leases in memory and in the database. `open` serves `leaseFiles` with no leases held. */
function leaseToolCases(open: () => Promise<Server>) {
  it("claims the entries a task built and returns the values it won in order, again after release or expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const server = await open();
    const items = [
      { id: 1, name: "first" },
      { id: 2, name: "second" },
    ];
    const claim = async () => (await server.engine.invoke("claim-items", { items, ttlSeconds: 60 })).output;
    expect(await claim()).toEqual({ claimed: items });
    expect(await claim()).toEqual({ claimed: [] });
    expect(await callTool(server, "release", { keys: ["item:1"] })).toMatchObject({ output: {} });
    expect(await claim()).toEqual({ claimed: [items[0]] });
    vi.setSystemTime(Date.now() + 59_999);
    expect(await claim()).toEqual({ claimed: [] });
    vi.setSystemTime(Date.now() + 1);
    expect(await claim()).toEqual({ claimed: items });
  });

  it("filters and claims in one call, returns each value as given and the key of an entry without one", async () => {
    const server = await open();
    await callTool(server, "claim", { entries: [{ key: "k1" }, { key: "k3" }], ttlSeconds: 60 });
    const entries = ["k1", "k2", "k3", "k4", "k5"].map(key => ({ key, value: "value of " + key }));
    const input = { entries, ttlSeconds: 60, limit: 2 };
    const { runId, output } = await callTool(server, "claim", input);
    expect(output).toEqual({ claimed: ["value of k2", "value of k4"] });
    expect(await invocation(server, runId, "lease/claim")).toMatchObject({
      started: { driver: "host", input: { value: input } },
      finished: { status: "succeeded", output: { value: { claimed: ["value of k2", "value of k4"] } } },
    });
    const given = [null, false, 0, "", [1, "two"], { nested: { list: [true] } }];
    const bare = await callTool(server, "claim", {
      entries: [{ key: "k5" }, ...given.map((value, i) => ({ key: "given-" + String(i), value }))],
      ttlSeconds: 60,
    });
    expect(bare.output).toEqual({ claimed: ["k5", ...given] });
  });

  it("records a release in the trace with the driver host", async () => {
    const server = await open();
    const { runId, output } = await callTool(server, "release", { keys: ["traced"] });
    expect(output).toEqual({});
    expect(await invocation(server, runId, "lease/release")).toMatchObject({
      started: { driver: "host", input: { value: { keys: ["traced"] } } },
      finished: { status: "succeeded", output: { value: {} } },
    });
  });

  it("fails a call outside the bounds as invalid without touching the store", async () => {
    const server = await open();
    const long = "a".repeat(513);
    const many = Array.from({ length: 1001 }, (_, i) => ({ key: "many-" + String(i) }));
    const refused = [
      { entries: many, ttlSeconds: 60 },
      { entries: [{ key: "" }], ttlSeconds: 60 },
      { entries: [{ key: long }], ttlSeconds: 60 },
      { entries: [{ key: "short" }], ttlSeconds: 0 },
      { entries: [{ key: "long" }], ttlSeconds: 604801 },
      { entries: [{ key: "half" }], ttlSeconds: 1.5 },
      { entries: [{ key: "negative" }], ttlSeconds: 60, limit: -1 },
      { entries: [{ key: "over" }], ttlSeconds: 60, limit: 1001 },
      { entries: [{ key: "extra" }], ttlSeconds: 60, extra: true },
      { entries: [{ key: "inner", extra: true }], ttlSeconds: 60 },
    ];
    for (const input of refused) {
      expect(await callTool(server, "claim", input)).toMatchObject({ code: codes.invalid });
    }
    const keys = ["many-0", "short", "long", "half", "negative", "over", "extra", "inner"];
    // None of the refused claims took its key.
    const held = await callTool(server, "claim", { entries: keys.map(key => ({ key })), ttlSeconds: 60 });
    expect(held.output).toEqual({ claimed: keys });
    for (const input of [{ keys: keys.concat(many.map(entry => entry.key)) }, { keys: [""] }, { keys, extra: 1 }]) {
      expect(await callTool(server, "release", input)).toMatchObject({ code: codes.invalid });
    }
    // None of the refused releases freed a key, and the longest keys are within the bounds.
    const fresh = ["many-1", "a".repeat(512), "\u{1f600}".repeat(512)].map(key => ({ key }));
    const all = [...keys.map(key => ({ key })), ...fresh];
    const { output } = await callTool(server, "claim", { entries: all, ttlSeconds: 60 });
    expect(output).toEqual({ claimed: fresh.map(entry => entry.key) });
  });

  it("fails a call with a key that is not valid text with a fixed sentence the trace keeps", async () => {
    const server = await open();
    const calls: ["claim" | "release", JsonObject][] = [
      ["claim", { entries: [{ key: "fine" }, { key: "a\u0000b" }], ttlSeconds: 60 }],
      ["release", { keys: ["fine", "a\u0000b"] }],
    ];
    for (const [tool, input] of calls) {
      const { runId, code } = await callTool(server, tool, input);
      expect(code).toBe(codes.tool);
      const { finished } = await invocation(server, runId, "lease/" + tool);
      expect(finished).toMatchObject({ status: "failed", error: codes.tool, errorText: refusedKey });
    }
    expect((await callTool(server, "claim", { entries: [{ key: "fine" }], ttlSeconds: 60 })).output).toEqual({
      claimed: ["fine"],
    });
  });
}

/** Claim a key, close the server, and return what the same claim gives on a new server opened the same way. */
async function claimAcrossRestart(url?: string) {
  const options = url ? { url } : {};
  const input = { entries: [{ key: "restart-item" }], ttlSeconds: 3600 };
  const first = await triggerServer(leaseFiles, options);
  expect((await callTool(first.server, "claim", input)).output).toEqual({ claimed: ["restart-item"] });
  await first.server.close({ graceMs: 0 });
  const second = await triggerServer(leaseFiles, { ...options, workspace: first.workspace });
  return (await callTool(second.server, "claim", input)).output;
}

describe("lease tools with leases in memory", () => {
  leaseToolCases(async () => (await triggerServer(leaseFiles)).server);

  it("loses its leases when the server closes", async () => {
    expect(await claimAcrossRestart()).toEqual({ claimed: ["restart-item"] });
  });
});

withPostgres("lease tools with leases in Postgres", (url, database) => {
  leaseToolCases(async () => {
    const { server } = await triggerServer(leaseFiles, { url: url() });
    await asAdmin("TRUNCATE quasit_leases", database);
    return server;
  });

  it("keeps its leases in the database across a restart", async () => {
    expect(await claimAcrossRestart(url())).toEqual({ claimed: [] });
  });
});

test("an inference task granted lease/claim claims through the model", async () => {
  const files = {
    ...leaseFiles,
    "tasks/pick/task.yaml": `description: Pick work
driver: inference
model: faux/faux-1
input: { type: object }
output: { type: object, properties: { done: { type: boolean } }, required: [done], additionalProperties: false }
tools:
  - alias: claim
    target: lease/claim
`,
    "tasks/pick/task.md": "Claim the item, then report that you are done.\n",
  };
  const steps = [
    { name: "claim", arguments: { entries: [{ key: "model-item" }], ttlSeconds: 60 } },
    { name: SUBMIT, arguments: { done: true } },
  ];
  const { server } = await apiServer(files, await createScriptedDriver(steps));
  const { runId, output } = await server.engine.invoke("pick", {});
  expect(output).toEqual({ done: true });
  expect((await invocation(server, runId, "lease/claim")).finished).toMatchObject({
    status: "succeeded",
    output: { value: { claimed: ["model-item"] } },
  });
  const again = await callTool(server, "claim", { entries: [{ key: "model-item" }], ttlSeconds: 60 });
  expect(again.output).toEqual({ claimed: [] });
});

test.each(["kv", "lease"])("a connection named %s fails start-up, because the name is reserved", async name => {
  const workspace = await serverWorkspace({
    ...leaseFiles,
    [settingsFile]: connectionSettings(`${name}:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n`),
  });
  const settings = join(workspace, settingsFile);
  const opening = openServer({
    workspace,
    memory: true,
    settings,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  const failure: unknown = await opening.then(
    server => server.close({ graceMs: 0 }).then(() => new Error("Started")),
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(QuasitError);
  expect(failure).toMatchObject({
    code: codes.invalid,
    message: `${settings}: Reserved for the server's own tools: the connection name at /connections/${name}`,
  });
});
