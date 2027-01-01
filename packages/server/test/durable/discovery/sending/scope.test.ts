import { expect, it, vi } from "vitest";

import { type Authorize, guardOf, type Scope, within } from "../../../../src/durable/discovery/sending/scope.js";

const { signal } = new AbortController();
const guard = guardOf(method => (method === "tools/call" ? "call" : method === "initialize" ? "setUp" : undefined));
const requestOf = (method = "tools/call", connection = "desk") => Object.freeze({ connection, method });

/** What a driver does for a request. */
async function send(request = requestOf()) {
  await guard.check(request, signal);
  guard.handOff(request);
}

/** A scope whose requests are all let go, and what was. */
function open(given: Partial<Scope> = {}) {
  const sent: string[] = [];
  const letting =
    (what: string): Authorize =>
    () =>
      Promise.resolve(() => void sent.push(what));
  const scope: Scope = { connection: "desk", setUp: letting("set-up"), call: letting("call"), ...given };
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
  const { connection, setUp } = open().scope;
  return { connection, setUp };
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
  let late: Promise<void> | undefined;
  await within({ connection: "desk", setUp }, () => {
    late = ended.promise.then(() => send(requestOf("initialize")));
    return Promise.resolve();
  });
  ended.resolve(undefined);
  await late?.finally(() => {
    expect(setUp).not.toHaveBeenCalled();
  });
}
