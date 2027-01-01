import { EventEmitter } from "node:events";

import { expect, it, onTestFinished, vi } from "vitest";

import { serveCommand } from "../../src/serve/command.js";
import type { OpeningEvents } from "../../src/server/saved/config.js";
import type { SavedServer } from "../../src/server/saved/open.js";
import { fakeKey } from "../support/fake-key.js";

type Opened = Pick<SavedServer, "runs" | "lost" | "close">;
const saved = vi.hoisted(() => ({ open: vi.fn<(events: OpeningEvents) => Promise<Opened>>() }));
vi.mock("../../src/server/saved/open.js", () => ({ openSavedServer: saved.open }));

const never = new Promise<never>(() => undefined);
const closing = (close: () => ReturnType<SavedServer["close"]>) => () =>
  Promise.resolve<Opened>({ runs: { status: "running" }, lost: never, close });
const lose = ({ onLost }: OpeningEvents) => {
  onLost?.();
  return never;
};
const fail = ({ onFailure }: OpeningEvents) => {
  onFailure?.(new Error("Unreadable"));
  return never;
};
const late = { msg: "shutdown failed", error: "The server did not close in time" };
const served = [{ msg: "ready" }, { msg: "stopping" }];
const clean = closing(() => Promise.resolve({ status: "stopped" }));

/** The seconds are counted from when the opening has begun, and the grace is 25 seconds. */
const ends = [
  { how: "a clean close", open: clean, signals: [0], endsAt: 0, status: 0, lines: [...served, { msg: "stopped" }] },
  { how: "a close that is not over", open: closing(() => never), signals: [0], endsAt: 85, lines: [...served, late] },
  { how: "an opening that is not over", open: () => never, signals: [0], endsAt: 85, lines: [late] },
  { how: "a second signal during that", open: () => never, signals: [0, 10], endsAt: 70, lines: [late] },
  { how: "a lock lost during it", open: lose, signals: [], endsAt: 0, lines: [{ error: "The database was lost" }] },
  {
    how: "a failed one that stays open",
    open: fail,
    signals: [],
    endsAt: 60,
    lines: [{ msg: "start-up failed" }, late],
  },
];

it.each(ends)("ends the process after $how", async ({ open, signals: signalsAt, endsAt, status = 1, lines }) => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const begun = Promise.withResolvers<undefined>();
  saved.open.mockImplementation(events => {
    begun.resolve(undefined);
    return open(events);
  });
  const signals = new EventEmitter();
  const exit = vi.fn<(status: number) => void>();
  const written: unknown[] = [];
  void serveCommand(["serve"], {
    ...{ env: { DATABASE_URL: "postgres://made-up" }, encryptionKey: fakeKey(1).toString("base64") },
    ...{ signals, exit, output: { log: (text: string) => written.push(JSON.parse(text)), error: () => undefined } },
    inference: () => never,
  });
  await begun.promise;
  const startsAt = Date.now();
  const until = (ms: number) => vi.advanceTimersByTimeAsync(startsAt + ms - Date.now());
  for (const at of signalsAt) {
    await until(at * 1000);
    signals.emit("SIGTERM");
  }
  if (endsAt > 0) {
    await until(endsAt * 1000 - 1);
    expect(exit).not.toHaveBeenCalled();
  }
  await until(endsAt * 1000);
  expect(exit.mock.calls).toEqual([[status]]);
  expect(written).toMatchObject(lines);
});
