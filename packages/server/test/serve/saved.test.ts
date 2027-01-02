import { EventEmitter, once } from "node:events";
import { createServer, type AddressInfo } from "node:net";

import { expect, it, onTestFinished, vi } from "vitest";

import { serveCommand } from "../../src/serve/command.js";
import type { OpeningEvents } from "../../src/server/saved/config.js";
import type { SavedServer } from "../../src/server/saved/open.js";
import { call } from "../support/call.js";
import { fakeKey } from "../support/fake-key.js";
import { outside } from "../support/outside.js";
import { proxy, withToken } from "../support/proxy.js";

type Opened = Pick<SavedServer, "runs" | "lost" | "close"> & Partial<SavedServer>;
const saved = vi.hoisted(() => ({ open: vi.fn<(events: OpeningEvents) => Promise<Opened>>() }));
vi.mock("../../src/server/saved/open.js", () => ({ openSavedServer: saved.open }));

const never = new Promise<never>(() => undefined);
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const closing = (close: () => ReturnType<SavedServer["close"]>) => () =>
  Promise.resolve<Opened>({ runs: { status: "running" }, lost: never, close });
const lose = ({ onLost }: OpeningEvents) => {
  onLost?.();
  return never;
};
const fail = ({ onFailure }: OpeningEvents) => {
  onFailure?.(new Error("Of another library, whose text is told to nobody"));
  return never;
};
const late = { msg: "shutdown failed", error: "The server did not close in time" };
const served = [{ msg: "ready" }, { msg: "stopping" }];
const clean = closing(() => Promise.resolve({ status: "stopped" }));

/** The seconds are counted from when the opening has begun, and the grace is 25 seconds. */
const ends = [
  { how: "a clean close", open: clean, signals: [0], endsAt: 0, status: 0, lines: [...served, { msg: "stopped" }] },
  {
    how: "a clean close that SIGINT asks for",
    open: clean,
    signal: "SIGINT",
    signals: [0],
    endsAt: 0,
    status: 0,
    lines: [...served, { msg: "stopped" }],
  },
  {
    how: "a second signal at a close that is not over",
    open: closing(() => never),
    signals: [0, 10],
    endsAt: 70,
    lines: [...served, { msg: "cancelling" }, late],
  },
  {
    how: "an opening that is over after the signal",
    open: () => sleep(5_000).then(clean),
    signals: [0],
    endsAt: 5,
    status: 0,
    lines: [...served, { msg: "stopped" }],
  },
  {
    how: "a close that is over only later",
    open: closing(() => sleep(100_000).then(() => ({ status: "stopped" }))),
    signals: [0],
    endsAt: 85,
    lines: [...served, late],
  },
  {
    how: "an opening that is over only later",
    open: () => sleep(100_000).then(clean),
    signals: [0],
    endsAt: 85,
    lines: [late],
  },
  {
    how: "a second signal at an opening that is not over",
    open: () => never,
    signals: [0, 10],
    endsAt: 70,
    lines: [late],
  },
  { how: "a lock lost during it", open: lose, signals: [], endsAt: 0, lines: [{ error: "The database was lost" }] },
  {
    how: "a close that fails and a lock lost after it",
    open: ({ onLost }: OpeningEvents) => {
      let isFailed = false;
      return closing(() => {
        // At the second call, which ends what is left.
        if (isFailed) {
          onLost?.();
        }
        isFailed = true;
        return Promise.reject(new Error("Of another library"));
      })();
    },
    signals: [0],
    endsAt: 0,
    lines: [...served, { msg: "shutdown failed", error: "The database was lost" }],
  },
  {
    how: "a failed one that stays open",
    open: fail,
    signals: [],
    endsAt: 60,
    lines: [{ msg: "start-up failed", error: "The server could not start" }, late],
  },
];

/** Serve with these variables, and give what ends it and each line of its log, which `signals` tells of as `line`. */
function serving(env: Record<string, string | undefined>, ...args: string[]) {
  const signals = new EventEmitter();
  const lines: string[] = [];
  const log = (text: string) => {
    lines.push(text);
    signals.emit("line");
  };
  const exit = vi.fn<(status: number) => void>();
  const ended = serveCommand(["serve", ...args], {
    ...{ env: { DATABASE_URL: "postgres://made-up", ...env }, encryptionKey: fakeKey(1).toString("base64") },
    ...{ signals, exit, output: { log, error: () => undefined } },
    inference: () => never,
  });
  return { signals, lines, exit, ended };
}

it.each(ends)("ends the process after $how", async row => {
  const { open, signal = "SIGTERM", signals: signalsAt, endsAt, status = 1, lines } = row;
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const begun = Promise.withResolvers<undefined>();
  saved.open.mockImplementation(events => {
    begun.resolve(undefined);
    return open(events);
  });
  const { signals, lines: written, exit } = serving({});
  await begun.promise;
  const startsAt = Date.now();
  const until = (ms: number) => vi.advanceTimersByTimeAsync(startsAt + ms - Date.now());
  for (const at of signalsAt) {
    await until(at * 1000);
    signals.emit(signal);
  }
  if (endsAt > 0) {
    await until(endsAt * 1000 - 1);
    expect(exit).not.toHaveBeenCalled();
  }
  await until(endsAt * 1000);
  expect(exit.mock.calls).toEqual([[status]]);
  // A reader that is behind holds the process for longer, and what lost can end meanwhile.
  await until(200_000);
  expect(written.map(line => JSON.parse(line) as unknown)).toMatchObject(lines);
});

it("acts once on a signal that arrives while the ready line is written", async () => {
  saved.open.mockImplementation(clean);
  const { signals, lines, ended } = serving({});
  signals.once("line", () => signals.emit("SIGTERM"));
  expect(await ended).toBe(0);
  expect(lines.map(line => JSON.parse(line) as unknown)).toMatchObject([...served, { msg: "stopped" }]);
});

it("closes the server and ends after an unexpected failure once it is open", async () => {
  const close = vi.fn(() => Promise.resolve({ status: "stopped" as const }));
  const runs = {
    get status(): "running" {
      throw new Error("Of a library, whose text is told to nobody");
    },
  };
  saved.open.mockImplementation(() => Promise.resolve({ runs, lost: never, close }));
  const { lines, exit, ended } = serving({});
  expect(await ended).toBe(1);
  expect(exit.mock.calls).toEqual([[1]]);
  expect(close).toHaveBeenCalled();
  const failed = { msg: "shutdown failed", error: "The server did not stop cleanly" };
  expect(lines.map(line => JSON.parse(line) as unknown)).toMatchObject([failed]);
});

const complete = {
  QUASIT_JWT_JWKS_URL: "https://quasit.example/keys",
  QUASIT_JWT_ISSUER: "secret-issuer",
  QUASIT_JWT_AUDIENCE: "secret-audience",
};
const incomplete: [fault: string, name: keyof typeof complete, value: string | undefined][] = [
  ["left out", "QUASIT_JWT_ISSUER", undefined],
  ["empty", "QUASIT_JWT_AUDIENCE", ""],
  ["http to another host", "QUASIT_JWT_JWKS_URL", "http://quasit.example/keys"],
  ["no URL", "QUASIT_JWT_JWKS_URL", "quasit.example"],
  ["a URL with a password", "QUASIT_JWT_JWKS_URL", "https://user:secret-password@quasit.example/keys"],
  ["ended by a new line", "QUASIT_JWT_AUDIENCE", "secret-audience\n"],
];

/** A port that is taken would be told of instead, if it was tried. */
it.each(incomplete)("does not start with a variable that is %s: %s", async (_, name, value) => {
  const taken = createServer().listen(0);
  await once(taken, "listening");
  onTestFinished(() => void taken.close());
  const port = String((taken.address() as AddressInfo).port);
  const { ended, lines } = serving({ ...complete, [name]: value }, "--api-port", port, "--health-port", port);
  expect(await ended).toBe(1);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(new RegExp(`"start-up failed","error":"(Set )?${name}[ ,]`));
  expect(lines[0]).not.toMatch(/quasit\.example|secret-/);
});

/** Serve an API that answers with whom it was told that a request is from, and give its port and its first line. */
async function mirrored(env: Record<string, string>) {
  const api: SavedServer["api"] = { fetch: (_, principal) => Response.json({ principal }) };
  saved.open.mockImplementation(async () => ({ ...(await clean()), api }));
  const { signals, lines, ended } = serving(env, "--api-port", "0");
  onTestFinished(async () => {
    signals.emit("SIGTERM");
    await ended;
  });
  await vi.waitFor(() => {
    expect(lines).toHaveLength(1);
  }, 10_000);
  const ready = JSON.parse(lines[0] ?? "") as { readonly apiPort: number; readonly asksForToken: boolean };
  const ask = async (host: string, headers: Record<string, string> = {}) =>
    (await fetch(`http://${host}:${String(ready.apiPort)}/who`, { headers })).json();
  return { ask, ready };
}

it.skipIf(outside === undefined)("listens for the network only if it asks for a token", async () => {
  const { env, tokenOf } = await proxy();
  const token = withToken(await tokenOf("ann"));
  const local = await mirrored({});
  expect(local.ready.asksForToken).toBe(false);
  expect(await local.ask("127.0.0.1", token)).toEqual({ principal: "local" });
  await expect(local.ask(outside ?? "", token)).rejects.toMatchObject({ cause: { code: "ECONNREFUSED" } });
  const refused = await call(local.ready.apiPort, "GET", "/who", undefined, { Host: "quasit.example" });
  expect(refused.status).toBe(403);

  const shared = await mirrored(env);
  expect(shared.ready.asksForToken).toBe(true);
  expect(await shared.ask(outside ?? "", token)).toEqual({ principal: "ann" });
  expect(await shared.ask(outside ?? "")).toEqual({ code: "unauthenticated" });
});
