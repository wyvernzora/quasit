import { expect, test, vi } from "vitest";

import type { KeyValueStore } from "@quasit/core";

import { git } from "../../../../test/git-fixture.js";
import { echoing } from "../support/ref-workspace.js";
import { pullServer } from "../support/pull-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** The key-value store of the server opened last, where it keeps its deployed commit. */
const kv = vi.hoisted(() => ({ store: undefined as KeyValueStore | undefined }));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return { ...actual, inMemoryKeyValueStore: () => (kv.store = actual.inMemoryKeyValueStore()) };
});

/** The pull gate of the server opened last, so a test can queue a pull without a request that shutdown would drop. */
const gates = vi.hoisted(() => ({ last: undefined as { pull(): Promise<unknown> } | undefined }));

vi.mock("../../dist/pull/gate.js", async original => {
  const actual = await original<typeof import("../../src/pull/gate.js")>();
  return {
    ...actual,
    pullGate(...args: Parameters<typeof actual.pullGate>) {
      const gate = actual.pullGate(...args);
      gates.last = gate;
      return gate;
    },
  };
});

type Step = "candidateCommit" | "refuseRewrite" | "loadCandidate";

/** The step of the next pull that, once it has settled, waits until the test releases it. */
const held = vi.hoisted(() => ({
  step: undefined as string | undefined,
  entered: Promise.withResolvers<undefined>(),
  release: Promise.withResolvers<undefined>(),
}));

vi.mock("../../dist/pull/candidate.js", async original => {
  const actual = await original<typeof import("../../src/pull/candidate.js")>();
  const holding =
    <A extends unknown[], R>(step: Step, work: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      const settled = await work(...args).then(
        value => ({ value }),
        (error: unknown) => ({ error }),
      );
      if (held.step === step) {
        held.entered.resolve(undefined);
        await held.release.promise;
      }
      if ("error" in settled) {
        throw settled.error;
      }
      return settled.value;
    };
  return {
    ...actual,
    candidateCommit: holding("candidateCommit", actual.candidateCommit),
    refuseRewrite: holding("refuseRewrite", actual.refuseRewrite),
    loadCandidate: holding("loadCandidate", actual.loadCandidate),
  };
});

const stored = () => kv.store?.get("quasit/deployment", "commit");

test.each<[string, Step, (p: Awaited<ReturnType<typeof pullServer>>) => Promise<unknown>]>([
  ["whose ref is unchanged, held in git", "candidateCommit", () => Promise.resolve()],
  ["held in the ancestry check", "refuseRewrite", p => p.advance(echoing("second"))],
  [
    "of a rewritten ref, held in the ancestry check",
    "refuseRewrite",
    p => Promise.resolve(git(p.root, "commit", "-q", "--amend", "--allow-empty", "-m", "Rewritten")),
  ],
  ["held in the candidate load", "loadCandidate", p => p.advance(echoing("second"))],
  [
    "of an invalid candidate, held in the candidate load",
    "loadCandidate",
    p => p.advance({ "tasks/bad/task.yaml": "x: 1\n" }),
  ],
])("a pull %s while shutdown begins is refused as closed and stores nothing", async (_, step, prepare) => {
  const p = await pullServer();
  await prepare(p);
  Object.assign(held, { step, entered: Promise.withResolvers(), release: Promise.withResolvers() });
  const pulled = gates.last?.pull();
  await held.entered.promise;
  const closing = p.server.close({ graceMs: 0 });
  held.release.resolve(undefined);
  await closing;
  await expect(pulled).resolves.toEqual({ code: "closed" });
  expect(p.seen("pulled")).toEqual([]);
  expect(p.seen("pull refused")).toMatchObject([{ code: "closed", reason: "The server is closing" }]);
  await expect(stored()).resolves.toEqual({ value: p.head });
});
