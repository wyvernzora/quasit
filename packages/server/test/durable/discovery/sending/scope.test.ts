import { expect, it, vi } from "vitest";

import type { HandedRequest } from "@quasit/connections";

import { OwnerLostError } from "../../../../dist/durable/changes/owner.js";
import {
  type Authorize,
  guardOf,
  type Scope,
  within as opened,
} from "../../../../dist/durable/discovery/sending/scope.js";

const { signal } = new AbortController();
const within = <T>(scope: Scope, work: () => Promise<T>) => opened(scope, work).result;
const guard = guardOf(method => (method === "tools/call" ? "call" : method === "initialize" ? "setUp" : undefined));
/** Resolves once whatever was due has run. */
const turn = () => new Promise(resolve => setImmediate(resolve));
const requestOf = (method = "tools/call", connection = "desk") => Object.freeze({ connection, method });

/** What a driver does for a request, which has no connection any more if it is refused. */
async function send(request = requestOf()) {
  try {
    await guard.check(request, signal);
    guard.handOff(request);
  } catch (error) {
    guard.outcome.ended(request);
    throw error;
  }
  return request;
}

/** A scope whose requests are all let go, and what was. */
function open(given: Partial<Scope> = {}) {
  const sent: string[] = [];
  const letting =
    (what: string): Authorize =>
    () =>
      Promise.resolve(() => void sent.push(what));
  const scope: Scope = { connection: "desk", signal, setUp: letting("set-up"), call: letting("call"), ...given };
  return { scope, sent };
}

it("each request is authorized by what it is for, in the scope that asked for it", async () => {
  const { scope, sent } = open();
  const other = open({ connection: "shop" });
  await Promise.all([
    within(scope, () => send(requestOf("initialize")).then(() => send())),
    within(other.scope, () => send(requestOf("tools/call", "shop"))),
  ]);
  expect([sent, other.sent]).toEqual([["set-up", "call"], ["call"]]);
});

it.each([
  ["of no call", () => send()],
  ["on another connection", () => within(open().scope, () => send(requestOf("tools/call", "shop")))],
  ["for a call while tools are listed", () => within(listing(), () => send())],
  ["that nobody asked for", () => within(open().scope, () => send(requestOf("response")))],
  ["that was not checked", () => within(open().scope, () => unchecked())],
  ["that uses the check of another", () => within(open().scope, () => swapped())],
  ["that is handed over twice", () => within(open().scope, () => twice())],
  ["that outlasts what asked for it", () => outlasting()],
  ["that begins once what asked for it has ended", () => begunLate()],
])("a request %s is refused", async (_, work) => {
  await expect(work()).rejects.toMatchObject({ name: "UnauthorizedRequestError" });
});

const listing = (): Scope => {
  const { setUp } = open().scope;
  return { connection: "desk", signal, setUp };
};

const unchecked = () =>
  Promise.resolve().then(() => {
    guard.handOff(requestOf());
  });

async function swapped() {
  await guard.check(requestOf(), signal);
  guard.handOff(requestOf());
}

async function twice() {
  const request = requestOf();
  await guard.check(request, signal);
  guard.handOff(request);
  guard.outcome.answered(request);
  guard.handOff(request);
}

async function outlasting() {
  const request = requestOf();
  const { scope, sent } = open();
  await within(scope, () => guard.check(request, signal));
  try {
    guard.handOff(request);
  } finally {
    expect(sent).toEqual([]);
  }
}

async function begunLate() {
  const ended = Promise.withResolvers<undefined>();
  const setUp = vi.fn<Authorize>();
  let late: Promise<unknown> | undefined;
  await within({ connection: "desk", signal, setUp }, () => {
    late = ended.promise.then(() => send(requestOf("initialize")));
    return Promise.resolve();
  });
  ended.resolve(undefined);
  await late?.finally(() => {
    expect(setUp).not.toHaveBeenCalled();
  });
}

const unavailable = new Error("unavailable");
const failed = new Error("the database is away");

it.each([
  ["as it is checked", () => Promise.reject(unavailable)],
  [
    "as it is handed over",
    () =>
      Promise.resolve(() => {
        throw unavailable;
      }),
  ],
])("the first request that is refused %s ends all at once, whatever the driver does then", async (_, call) => {
  const setUp = vi.fn<Authorize>();
  const went = Promise.withResolvers<undefined>();
  const { result, settled } = opened({ connection: "desk", signal, setUp, call }, async signal => {
    await send().catch(() => undefined);
    expect(signal.reason).toBe(unavailable);
    await expect(send(requestOf("initialize"))).rejects.toBe(unavailable);
    await went.promise;
    return "fabricated";
  });
  await expect(result).rejects.toBe(unavailable);
  expect(setUp).not.toHaveBeenCalled();
  const ended = vi.fn();
  void settled.then(ended);
  await turn();
  expect(ended).not.toHaveBeenCalled();
  went.resolve(undefined);
  await settled;
});

it("what has its result hears of no check any more, and ends those that are under way", async () => {
  const held = Promise.withResolvers<() => void>();
  let checking: AbortSignal | undefined;
  const setUp: Authorize = signal => {
    checking = signal;
    return held.promise;
  };
  let late: Promise<unknown> | undefined;
  const { result } = opened({ connection: "desk", signal, setUp }, () => {
    late = send(requestOf("initialize")).catch((error: unknown) => error);
    return Promise.resolve("done");
  });
  await expect(result).resolves.toBe("done");
  await expect.poll(() => checking?.aborted).toBe(true);
  held.reject(failed);
  await expect(late).resolves.toBe(failed);
});

const sanitized = new Error("Call failed");
const stopped = new Error("stopped");
const ownerLost = new OwnerLostError("the run has another owner");
const refuseStopped = () => {
  throw stopped;
};
const refusing = (reason: Error) => ({ setUp: () => Promise.reject(reason) });
const askAgain = () => send(requestOf("initialize"));
const lost = { name: "LostAnswerError" };

interface Ending {
  readonly given?: Partial<Scope>;
  readonly then?: (request: HandedRequest, caller: AbortController) => unknown;
  readonly end: object;
}

it.each<[string, Ending]>([
  ["whose answer never came", { end: lost }],
  ["that was answered with an error", { then: guard.outcome.answered, end: sanitized }],
  ["whose time is over, though no signal says so", { given: { refuseStopped }, end: stopped }],
  ["during which another request is refused", { given: refusing(unavailable), then: askAgain, end: lost }],
  [
    "during which the run is found to have another owner",
    { given: refusing(ownerLost), then: askAgain, end: ownerLost },
  ],
  [
    "that nobody waits for any more",
    {
      then: (_, caller) => {
        caller.abort(stopped);
      },
      end: stopped,
    },
  ],
])("a sent call %s ends with what is known of it", async (_, { given, then, end }) => {
  const caller = new AbortController();
  const { scope } = open({ signal: caller.signal, ...given });
  const sending = within(scope, async () => {
    const request = await send();
    await then?.(request, caller);
    throw sanitized;
  });
  await expect(sending).rejects.toMatchObject(end);
});

it("nothing has settled before each request has let go of its connection, however long after the result", async () => {
  const requests: HandedRequest[] = [];
  const { result, settled } = opened(open().scope, async () => {
    requests.push(await send(requestOf("initialize")), await send());
  });
  await result;
  const ended = vi.fn();
  void settled.then(ended);
  for (const request of requests) {
    await turn();
    expect(ended).not.toHaveBeenCalled();
    guard.outcome.ended(request);
  }
  await settled;
});
