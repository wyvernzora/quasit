import { inspect } from "node:util";

import { expect, it, onTestFinished, vi } from "vitest";

import type { Secrets } from "@quasit/connections";
import type { ToolPolicy } from "@quasit/core";

import { connectionHolder } from "../../../src/connections/holder.js";
import { openEnvelope, sealEnvelope } from "../../../src/durable/frames/envelope.js";
import { admitting, calling, withRevisions } from "../../support/admission.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { owning, toolOf } from "../../support/durable/graph.js";

const sealing = { keys: fakeRing, lineage: "run-1" };
const files = {
  ...calling("jobs/root", "root", ["own/read", "own/read", "jobs/step", "tickets/request"]),
  ...calling("jobs/step", "step", ["own/read"]),
};
const deployed = { tasks: new Map(), mounts: [] };
const secrets: Secrets = () => ({ value: "Bearer sentinel-token" });
const entry = {
  driver: "http",
  baseUrl: "http://sentinel.example/tickets",
  auth: { header: "X-Sentinel", secret: "sentinel-name" },
};

withRevisions("the terms of an admitted run", stored => {
  it("open as they were, whatever the server's tools, policy and connections have become", async () => {
    const connections = connectionHolder(secrets);
    connections.apply({ tickets: entry }, deployed);
    const tool = toolOf("own/read", { readOnly: true });
    const contract = structuredClone(tool.contract);
    let refusedAlias = "tool1";
    const policy: ToolPolicy = (_, { alias }) => alias !== refusedAlias;
    const own = { ...owning(tool), policy, connections };
    const envelope = await admitting(files, stored().store, {}, own);
    const sealed = await sealEnvelope(envelope, sealing);
    refusedAlias = "tool0";
    Object.assign(tool.contract, { description: "changed" });
    connections.apply({ tickets: { ...entry, baseUrl: "http://sentinel.example/other" } }, deployed);

    const { terms, snapshot } = await openEnvelope(sealed, sealing);
    const [root, step] = snapshot.tasks.map(({ revision }) => revision);
    expect(terms.hosts).toStrictEqual([{ contract, driver: "host", schemaTier: "strict", readOnly: true }]);
    expect(terms.grants).toStrictEqual([
      { callerRevision: root, alias: "tool0", target: "own/read", allowed: true },
      { callerRevision: root, alias: "tool1", target: "own/read", allowed: false },
      { callerRevision: root, alias: "tool2", target: "jobs/step", allowed: true },
      { callerRevision: step, alias: "tool0", target: "own/read", allowed: true },
    ]);
    const later = (await admitting(files, stored().store, {}, own)).terms;
    expect(later.grants.map(({ allowed }) => allowed)).toEqual([false, true, true, false]);
    expect(later.hosts[0]?.contract.description).toBe("changed");
    expect(terms.sources).toEqual([{ name: "tickets", identity: expect.stringMatching(/^[0-9a-f]{64}$/) as string }]);
    expect(later.sources[0]?.identity).not.toBe(terms.sources[0]?.identity);
  });

  it("show nothing of a connection's settings or secret, and neither does a log", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map(method =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const connections = connectionHolder(secrets);
    connections.apply({ tickets: entry }, deployed);
    const envelope = await admitting(files, stored().store, {}, { ...owning(toolOf("own/read")), connections });
    expect(envelope.terms.sources[0]?.identity).not.toBeNull();
    const seen =
      JSON.stringify(envelope) +
      inspect(
        spies.flatMap(spy => spy.mock.calls),
        { depth: 20 },
      );
    expect(seen.toLowerCase()).not.toContain("sentinel");
  });
});
