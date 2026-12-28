import { expect, test } from "vitest";

import { type OverlaidSnapshot, type OverlayCatalog, parseOverlay } from "@quasit/catalog";
import { codes, QuasitError, type ToolSource } from "@quasit/core";

import { catalogHolder } from "../../src/workspace/catalog-holder.js";
import { checkedCatalog } from "../../src/check/mount-names.js";
import { workspaceChecker } from "../../src/check/workspace.js";

const never = new AbortController().signal;
const none = parseOverlay({}, {});
const limits = (timeoutMs: number) => ({ timeoutMs, memoryMb: 512 });

/** A catalog whose overlaid load settles only when the test says, and which counts its loads. */
function heldCatalog() {
  const held = Promise.withResolvers<OverlaidSnapshot>();
  const loads: string[] = [];
  const catalog: OverlayCatalog = {
    snapshot: () => Promise.reject(new Error("Not read")),
    overlaid: () => (loads.push("load"), held.promise),
  };
  return { catalog, loads, held };
}

/** A source that never answers and keeps the signal it was asked with. */
function silentSource() {
  const signals: AbortSignal[] = [];
  const source: ToolSource = {
    name: "wiki",
    list: signal => (signals.push(signal), new Promise(() => undefined)),
  };
  return { source, signals };
}

const checker = (catalog: OverlayCatalog, sources: ToolSource[], timeoutMs = 60_000) => {
  const connections = () => ({ sources, broken: new Set<string>(), release: () => undefined });
  return workspaceChecker({ catalog, connections, roots: [], drivers: {}, limits: limits(timeoutMs) });
};

test("a check whose client has already gone away loads and lists nothing", async () => {
  const { catalog, loads } = heldCatalog();
  const { source, signals } = silentSource();
  await expect(checker(catalog, [source])(none, AbortSignal.abort())).rejects.toMatchObject({
    code: codes.cancelled,
  });
  expect([loads, signals]).toEqual([[], []]);
});

test("the deadline holds while the workspace loads, with no TypeScript task to type-check", async () => {
  const { catalog, held } = heldCatalog();
  // Only the deadline can end it: the load never settles first.
  await expect(checker(catalog, [], 10)(none, never)).rejects.toMatchObject({ code: codes.timeout });
  held.reject(new QuasitError(codes.invalid, "tasks/x/task.yaml: refused after the deadline"));
});

test("the deadline and the client's going away each stop a listing that does not answer", async () => {
  const { catalog, held } = heldCatalog();
  held.resolve({ tasks: new Map(), mounts: [], files: new Map(), directories: new Map() });
  const late = silentSource();
  await expect(checker(catalog, [late.source], 10)(none, never)).rejects.toMatchObject({ code: codes.timeout });
  expect(late.signals.map(signal => signal.aborted)).toEqual([true]);
  const left = silentSource();
  const client = new AbortController();
  const checking = checker(catalog, [left.source])(none, client.signal);
  await expect.poll(() => left.signals.length).toBe(1);
  client.abort();
  await expect(checking).rejects.toMatchObject({ code: codes.cancelled });
  expect(left.signals.map(signal => signal.aborted)).toEqual([true]);
});

test("a refused load names the commit it read, though a pull replaces the catalog while it loads", async () => {
  const connections = () => [];
  const first = heldCatalog();
  const holder = catalogHolder(checkedCatalog(first.catalog, connections, "a".repeat(40)), "/workspace");
  const checking = checker(holder, [])(none, never);
  await expect.poll(() => first.loads.length).toBe(1);
  holder.replace(checkedCatalog(heldCatalog().catalog, connections, "b".repeat(40)));
  first.held.reject(new QuasitError(codes.invalid, "tasks/x/task.ts: Unexpected token"));
  expect(await checking).toMatchObject({ ok: false, commit: "a".repeat(40), diagnostics: [{ code: "invalid" }] });
});
