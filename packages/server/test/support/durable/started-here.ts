import { onTestFinished, vi } from "vitest";

import { inMemoryKeyValueStore } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { type PreparingHost, preparingOn } from "../../../dist/durable/host/prepare.js";
import type { ReadSchedule } from "../../../dist/durable/patient-read.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";

import { builtRing } from "./built-ring.ts";
import { preparing } from "./evaluated.ts";
import type { Admitted } from "./hosted.ts";
import { readyConnections } from "./ready-connections.ts";
import type { Scripted } from "./scripted.ts";
import { contentHost } from "./sending.ts";
import type { DurableWorker } from "./worker.ts";
import { driverOf } from "./world.ts";

type Own = Pick<PreparingHost, "revisions"> &
  Partial<Omit<PreparingHost, "connections"> & { connections: Pick<Scripted["connections"], "acquire"> }>;

/** What the server prepares its runs with, but for what the test gives. */
export function preparingHere({ connections = { acquire: vi.fn() }, ...own }: Own) {
  const driver = createTypeScriptDriver({ timeoutMs: 600_000 });
  onTestFinished(() => driver.close());
  return preparingOn({
    keys: builtRing,
    connections: readyConnections(connections),
    changes: contentHost,
    keyValues: inMemoryKeyValueStore(),
    policy: toolPolicy,
    driver,
    inference: driverOf({}),
    sender: { send: vi.fn() },
    db: { query: vi.fn() },
    ...own,
  });
}

/** Start a run on this process's own worker, put together as the server does it. */
export async function startHere(durable: DurableWorker, run: Admitted, own: Own, schedule?: ReadSchedule) {
  const prepare = preparingHere(own);
  preparing.set(run.id, async sealed => {
    const { load, ...given } = await prepare(run.id, sealed);
    return { ...given, load: reading => load({ ...reading, ...(schedule && { schedule }) }) };
  });
  durable.runs().ready();
  await durable.runs().start({ id: run.id, input: run.sealed, timeoutMs: 600_000, attributes: {} });
}
