import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { CredentialSynchronizationError, ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes } from "@quasit/core";

import { openInferenceDriver } from "../../src/driver/create.js";
import { Attempt, type SignInOutcome } from "../../src/sign-in/attempt.js";
import { intercept } from "../support/codex/provider.js";
import { access, config, credentials } from "../support/codex/runtime.js";
import { codexAccount, confirmed, pending, refused, sentinels } from "../support/codex/sign-in.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A driver whose provider is the test's, with what its sign-ins came to. */
async function signingIn(store = credentials()) {
  const requests: unknown[] = [];
  const inference = intercept(requests, () => undefined, Promise.resolve());
  const account = codexAccount((url, options) => inference(url as string, options ?? {}));
  vi.stubGlobal("WebSocket", undefined);
  vi.stubGlobal("fetch", account.fetch);
  const driver = await openInferenceDriver({ authPath: store.authPath });
  onTestFinished(() => driver.close());
  const signIn = driver.providers[0]?.signIn ?? expect.fail("No sign-in is offered");
  const outcomes: SignInOutcome[] = [];
  const begin = () => signIn.begin(outcome => outcomes.push(outcome));
  const ended = (outcome: SignInOutcome) =>
    vi.waitFor(() => {
      expect(outcomes).toEqual([outcome]);
    }, 10_000);
  /** The versions of the credential that prompts are sent with. */
  const served = async () => {
    await driver.run({ ...config, prompt: "private-prompt" });
    return (requests.at(-1) as { authorization: string }).authorization;
  };
  const stored = () => readFileSync(store.authPath, "utf8");
  return { ...{ account, driver, signIn, outcomes, begin, ended, served, stored }, ...store };
}

test("a confirmed code is stored, and the same driver runs with it", async () => {
  const { account, driver, signIn, begin, ended, served, stored } = await signingIn();
  await expect(served()).rejects.toMatchObject({ code: codes.provider });
  const code = await begin();
  expect(code).toEqual({
    ...{ userCode: "CODE-1", address: "https://auth.openai.com/codex/device" },
    endsAt: expect.closeTo(Date.now() + 900_000, -4) as number,
  });
  expect(await signIn.status()).toEqual({ state: "signed_out", attempt: { endsAt: code.endsAt } });

  account.poll = confirmed;
  await ended("signed_in");
  expect(await signIn.status()).toMatchObject({ state: "signed_in", attempt: { outcome: "signed_in" } });
  expect(JSON.parse(stored())).toMatchObject({ "openai-codex": { type: "oauth", access: access("fresh") } });
  expect(await served()).toBe("Bearer " + access("fresh"));
  await driver.close();
  await expect(begin()).rejects.toMatchObject({ code: codes.closed });
});

type SigningIn = Awaited<ReturnType<typeof signingIn>>;

test.each<[string, (on: SigningIn) => Promise<unknown>, boolean]>([
  ["another sign-in", ({ begin }) => begin(), true],
  ["a stop", ({ signIn }) => signIn.stop(), true],
  ["a sign-out", ({ signIn }) => signIn.signOut(), false],
  ["a close", ({ driver }) => driver.close(), true],
])("%s ends a sign-in whose code is confirmed, until when the credential before serves", async (_, act, isLeft) => {
  const store = credentials();
  store.save("before");
  const on = await signingIn(store);
  const before = on.stored();
  await on.begin();
  const exchanged = Promise.withResolvers<Response>();
  const { exchange } = on.account;
  on.account.exchange = () => exchanged.promise;
  on.account.poll = confirmed;
  await vi.waitFor(() => {
    expect(on.account.asked).toContain("exchange");
  }, 10_000);
  expect(await on.served()).toBe("Bearer " + access("before"));
  on.account.poll = pending;
  await act(on);
  expect(on.outcomes).toEqual(["stopped"]);
  exchanged.resolve(await exchange());
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(JSON.parse(on.stored())).toEqual(isLeft ? JSON.parse(before) : {});
});

const fail = () => Promise.reject(new TypeError("s3cr3t"));

test.each<[SignInOutcome, string, (on: SigningIn) => unknown]>([
  ["unavailable", "the provider refuses", ({ account }) => Object.assign(account, { poll: refused })],
  ["unavailable", "nobody answers", ({ account }) => Object.assign(account, { poll: fail })],
  [
    "unavailable",
    "a confirmed code is not taken",
    ({ account }) => Object.assign(account, { poll: confirmed, exchange: refused }),
  ],
])("a sign-in is %s where %s", async (outcome, _, meanwhile) => {
  const on = await signingIn();
  await on.begin();
  meanwhile(on);
  await on.ended(outcome);
  const told = JSON.stringify(await on.signIn.status());
  expect(told).toContain(outcome);
  expect(sentinels.filter(text => told.includes(text))).toEqual([]);
});

test("a sign-in that cannot be written leaves the one before, which serves on", async () => {
  const store = credentials();
  store.save("before");
  const { account, authPath, begin, ended, served, signIn } = await signingIn(store);
  // The new file is written there first.
  mkdirSync(authPath + ".tmp");
  await begin();
  account.poll = confirmed;
  await ended("unstored");
  expect(await signIn.status()).toMatchObject({ state: "signed_in", attempt: { outcome: "unstored" } });
  expect(await served()).toBe("Bearer " + access("before"));
});

test("a damaged file is told as such until a sign-in starts it again, and one that cannot be read stays", async () => {
  const { account, authPath, begin, outcomes, signIn, stored } = await signingIn();
  account.poll = confirmed;
  const signedIn = async () => {
    await begin();
    await vi.waitFor(async () => {
      expect((await signIn.status()).attempt).toHaveProperty("outcome");
    }, 10_000);
    return (await signIn.status()).state;
  };
  mkdirSync(authPath);
  expect(await signIn.status()).toEqual({ state: "unreadable" });
  expect(await signedIn()).toBe("unreadable");
  rmSync(authPath, { recursive: true });
  writeFileSync(authPath, "s3cr3t");
  expect(await signIn.status()).toMatchObject({ state: "damaged" });
  await expect(signIn.signOut()).rejects.toMatchObject({ code: codes.unavailable });
  expect(stored()).toBe("s3cr3t");
  expect(await signedIn()).toBe("signed_in");
  expect(outcomes).toEqual(["unstored", "signed_in"]);
});

test("what goes wrong where the end is heard ends no process", async () => {
  const { signIn } = await signingIn();
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", unhandled);
  });
  await signIn.begin(() => {
    throw new Error("The log is full");
  });
  await signIn.stop();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(unhandled).not.toHaveBeenCalled();
});

test("a sign-out that Pi could not follow after the removal is done", async () => {
  const { signIn } = await signingIn();
  const removed = new CredentialSynchronizationError("openai-codex", "logout", undefined, {});
  vi.spyOn(ModelRuntime.prototype, "logout").mockRejectedValueOnce(removed);
  await expect(signIn.signOut()).resolves.toBeUndefined();
});

test("no sign-in begins where the provider refuses a code or gives none within 20 seconds", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { account, begin, outcomes } = await signingIn();
  const refusal = /^There is no code to sign in with$/;
  account.code = fail;
  await expect(begin()).rejects.toThrow(refusal);
  account.code = () => new Promise(() => undefined);
  const refused = expect(begin()).rejects.toThrow(refusal);
  await vi.advanceTimersByTimeAsync(19_000);
  expect(outcomes).toEqual(["unavailable"]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(outcomes).toEqual(["unavailable", "unavailable"]);
  await refused;
});

test("a provider that has an address or a question in place of a code is unavailable", async () => {
  const sent = new Attempt(asked => {
    asked.notify({ type: "auth_url", url: "https://localhost" });
    return asked.signal?.aborted ? Promise.reject(new Error("Ended")) : Promise.resolve();
  });
  const questioned = new Attempt(asked => asked.prompt({ type: "text", message: "Which domain?" }));
  expect(await Promise.all([sent.over, questioned.over])).toEqual(["unavailable", "unavailable"]);
});

test("an attempt ends with its code, also where the provider goes on", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const given = {
    type: "device_code",
    userCode: "CODE-1",
    verificationUri: "https://localhost",
    expiresInSeconds: 60,
  } as const;
  let giveAgain: () => void = () => undefined;
  const attempt = new Attempt(asked => {
    giveAgain = () => {
      asked.notify(given);
    };
    giveAgain();
    return new Promise((_, reject) => {
      asked.signal?.addEventListener("abort", () => {
        reject(new Error("Ended"));
      });
    });
  });
  const code = await attempt.code;
  await vi.advanceTimersByTimeAsync(58_000);
  expect(attempt.outcome).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1_000);
  expect([attempt.outcome, Date.now() >= (code?.endsAt ?? Infinity)]).toEqual(["expired", true]);
  giveAgain();
  expect(vi.getTimerCount()).toBe(0);
});

test("a credential that was stored just before the end is a sign-in", async () => {
  const stored = new CredentialSynchronizationError("openai-codex", "login", undefined, {});
  const attempt = new Attempt(() => Promise.reject(stored));
  attempt.end("stopped");
  expect(await attempt.over).toBe("signed_in");
});
