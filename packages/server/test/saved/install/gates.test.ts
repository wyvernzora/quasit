import { expect, it, onTestFinished, vi } from "vitest";

import { type ResourceGates, resourceGates, type Target } from "../../../src/saved/install/gates.js";

/** Something held, which counts its releases. */
const held = () => ({ release: vi.fn<() => void>() });

/** Resolves once what was already due has run, an unhandled rejection reported included. */
const settled = () => new Promise(resolve => setImmediate(resolve));

const present = (...ids: string[]) => new Map<string, Target>(ids.map(id => [id, "present"]));

/** Gates on which `ids` are ready in generation 1. */
async function readyGates(...ids: string[]) {
  const gates = resourceGates();
  const first = gates.close(1, present(...ids));
  first.committed();
  for (const id of ids) {
    expect(await first.install(id, () => Promise.resolve(held()))).toBe(true);
  }
  return gates;
}

function prepared(gates: ResourceGates, ...closure: string[]) {
  const lease = held();
  const preparation = gates.prepare(closure, () => lease);
  if (!preparation) {
    throw new Error(`${closure.join()} is not ready`);
  }
  return { ...preparation, lease };
}

const isReady = (gates: ResourceGates, ...closure: string[]) => gates.prepare(closure, held) !== undefined;

it("starts no prepared work while the commit of a changed secret is unacknowledged", async () => {
  const gates = await readyGates("mail", "chat");
  const unsent = prepared(gates, "chat", "mail");
  const unaffected = prepared(gates, "chat");
  const send = vi.fn<() => string>(() => "sent");
  const acknowledged = Promise.withResolvers<undefined>();

  const change = gates.close(2, present("mail"));
  const outcome = acknowledged.promise.then(change.committed);

  expect(unsent.start(send)).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
  expect(unsent.lease.release).not.toHaveBeenCalled();
  expect(isReady(gates, "chat", "mail")).toBe(false);
  expect(gates.generation("mail")).toBe(1);
  expect(unaffected.start(send)).toEqual({ value: "sent" });
  expect(isReady(gates, "chat")).toBe(true);

  acknowledged.resolve(undefined);
  await outcome;
  expect(gates.generation("mail")).toBe(2);
  expect(isReady(gates, "mail")).toBe(false);
  expect(await change.install("mail", () => Promise.resolve(held()))).toBe(true);
  expect(unsent.start(send)).toBeUndefined();
  expect(prepared(gates, "chat", "mail").start(send)).toEqual({ value: "sent" });
  expect(send).toHaveBeenCalledTimes(2);
  unsent.release();
  unsent.release();
  expect(unsent.lease.release).toHaveBeenCalledTimes(1);
});

it("releases a late installation that a newer change has replaced", async () => {
  const gates = await readyGates("mail");
  const stale = held();
  const late = Promise.withResolvers<typeof stale>();
  const last = Promise.withResolvers<typeof stale>();
  const older = gates.close(2, present("mail"));
  older.committed();
  const lateInstall = older.install("mail", () => late.promise);
  const lastInstall = older.install("mail", () => last.promise);

  // It intends the same generation, as a retry of a change can.
  const newer = gates.close(2, present("mail"));
  newer.committed();
  late.resolve(stale);
  const reopened = await lateInstall;

  expect(isReady(gates, "mail")).toBe(false);
  expect(reopened).toBe(false);
  expect(stale.release).toHaveBeenCalledTimes(1);

  const current = held();
  expect(await newer.install("mail", () => Promise.resolve(current))).toBe(true);
  const ready = prepared(gates, "mail");
  last.resolve(stale);
  expect(await lastInstall).toBe(false);
  expect(stale.release).toHaveBeenCalledTimes(2);
  older.rolledBack();
  expect(ready.start(() => "sent")).toEqual({ value: "sent" });
  expect(current.release).not.toHaveBeenCalled();
});

it("requires new preparations after a rollback, then again after a rotation of the same account", async () => {
  const gates = await readyGates("mail");
  const send = vi.fn<() => void>();
  const first = prepared(gates, "mail");
  gates.close(2, present("mail")).rolledBack();

  expect(first.start(send)).toBeUndefined();
  expect(gates.generation("mail")).toBe(1);
  const second = prepared(gates, "mail");
  const third = prepared(gates, "mail");
  expect(second.start(send)).toBeDefined();

  const rotation = gates.close(2, present("mail"));
  rotation.committed();
  await rotation.install("mail", () => Promise.resolve(held()));
  expect(third.start(send)).toBeUndefined();
  expect(prepared(gates, "mail").start(send)).toBeDefined();
  expect(send).toHaveBeenCalledTimes(2);
});

it("blocks only work on a failed installation until it succeeds, and never repeats a started send", async () => {
  const gates = await readyGates("mail", "chat");
  const accepted = prepared(gates, "mail");
  const send = vi.fn<() => void>();
  accepted.start(send);
  expect(accepted.start(send)).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);

  const change = gates.close(2, present("mail", "chat"));
  change.committed();
  expect(await change.install("mail", () => Promise.reject(new Error("token hunter2 refused")))).toBe(false);
  expect(await change.install("chat", () => Promise.resolve(held()))).toBe(true);
  expect(gates.failed()).toEqual(["mail"]);
  expect(isReady(gates, "mail", "chat")).toBe(false);
  expect(isReady(gates, "chat")).toBe(true);

  expect(await change.install("mail", () => Promise.resolve(held()))).toBe(true);
  expect(gates.failed()).toEqual([]);
  expect(isReady(gates, "mail", "chat")).toBe(true);
  expect(accepted.start(send)).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
  expect(accepted.lease.release).not.toHaveBeenCalled();
  accepted.release();
  expect(accepted.lease.release).toHaveBeenCalledTimes(1);
});

it("keeps work on a missing target blocked, and builds nothing for it", async () => {
  const gates = await readyGates("mail", "chat");
  const change = gates.close(2, new Map<string, Target>([["mail", "missing"]]));
  change.committed();
  const build = vi.fn(() => Promise.resolve(held()));

  expect(await change.install("mail", build)).toBe(false);
  expect(await change.install("chat", build)).toBe(false);
  expect(build).not.toHaveBeenCalled();
  expect(isReady(gates, "chat", "mail")).toBe(false);
  expect(isReady(gates, "chat")).toBe(true);
  expect(gates.failed()).toEqual([]);
});

it("stays closed after a later rollback while an earlier outcome is unknown", async () => {
  const gates = await readyGates("mail");
  const build = vi.fn(() => Promise.resolve(held()));
  const unknown = gates.close(2, present("mail"));
  gates.close(3, present("mail")).rolledBack();

  expect(await unknown.install("mail", build)).toBe(false);
  expect(build).not.toHaveBeenCalled();
  expect(isReady(gates, "mail")).toBe(false);

  unknown.committed();
  unknown.rolledBack();
  expect(isReady(gates, "mail")).toBe(false);
  expect(gates.generation("mail")).toBe(2);
  expect(await unknown.install("mail", build)).toBe(true);
  expect(isReady(gates, "mail")).toBe(true);
});

it("restores the first readiness once two overlapping changes have rolled back", async () => {
  const gates = await readyGates("mail");
  const older = gates.close(2, present("mail", "new"));
  const newer = gates.close(3, present("mail", "new"));

  older.rolledBack();
  expect(isReady(gates, "mail")).toBe(false);
  newer.rolledBack();
  expect(isReady(gates, "mail")).toBe(true);
  expect(isReady(gates, "new")).toBe(false);
  expect(gates.generation("mail")).toBe(1);
});

it("drops the errors of late installations", async () => {
  const gates = await readyGates("mail");
  const late = Promise.withResolvers<ReturnType<typeof held>>();
  const older = gates.close(2, present("mail"));
  older.committed();
  const lateInstall = older.install("mail", () => late.promise);
  const lateFailure = older.install("mail", () => late.promise.then(() => Promise.reject(new Error("refused"))));
  const newer = gates.close(3, present("mail"));
  const release = vi.fn(() => {
    throw new Error("token hunter2 refused");
  });
  late.resolve({ release });

  await expect(lateInstall).resolves.toBe(false);
  expect(release).toHaveBeenCalledTimes(1);
  expect(await lateFailure).toBe(false);
  newer.rolledBack();
  expect(gates.failed()).toEqual([]);
});

it("starts nothing on a released preparation", async () => {
  const preparation = prepared(await readyGates("mail"), "mail");
  const send = vi.fn<() => void>();
  preparation.release();
  expect(preparation.start(send)).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it("starts nothing from inside a start", async () => {
  const preparation = prepared(await readyGates("mail"), "mail");
  const send = vi.fn<() => void>();
  expect(preparation.start(() => preparation.start(send))).toEqual({ value: undefined });
  expect(send).not.toHaveBeenCalled();
});

it("starts nothing after a start that threw", async () => {
  const preparation = prepared(await readyGates("mail"), "mail");
  const send = vi.fn<() => void>(() => {
    throw new Error("Not sent");
  });
  expect(() => preparation.start(send)).toThrow("Not sent");
  expect(preparation.start(send)).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it("leaves no rejection unhandled when the release of a late installation fails later", async () => {
  const gates = await readyGates("mail");
  const unhandled = vi.fn<(error: unknown) => void>();
  process.on("unhandledRejection", unhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", unhandled);
  });
  const late = Promise.withResolvers<{ release: () => Promise<void> }>();
  const older = gates.close(2, present("mail"));
  older.committed();
  const lateInstall = older.install("mail", () => late.promise);
  gates.close(3, present("mail"));
  // Not a spy, which would handle the rejection itself.
  late.resolve({ release: () => Promise.reject(new Error("token hunter2 refused")) });

  expect(await lateInstall).toBe(false);
  await settled();
  expect(unhandled).not.toHaveBeenCalled();
});
