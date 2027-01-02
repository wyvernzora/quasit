import { expect, it, onTestFinished, vi } from "vitest";

import type { Sender } from "@quasit/api";
import { beginSignIn, listProviders, signOut, stopSignIn } from "@quasit/api/internal";
import { createInferenceDriver } from "@quasit/driver-inference";

import { credentials } from "../../../../driver-inference/test/support/codex/runtime.js";
import {
  codexAccount,
  confirmed,
  pending,
  refused,
  sentinels,
} from "../../../../driver-inference/test/support/codex/sign-in.js";
import { decisions } from "../../support/durable/decisions.js";
import { apiWorkspace, refusalOf } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

const providerId = "openai-codex";
const named = { providerId, name: "OpenAI Codex" };

/** The providers of a real driver, whose provider is the test's. */
async function signingIn(given: { readonly authPath?: string } = credentials()) {
  const account = codexAccount(globalThis.fetch);
  vi.stubGlobal("fetch", account.fetch);
  const driver = await createInferenceDriver(given.authPath ? { authPath: given.authPath } : {});
  onTestFinished(async () => {
    await driver.close();
    vi.unstubAllGlobals();
  });
  return { account, providers: driver.providers };
}

withPostgres("the sign-in to a provider", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is told to the list and the log without its code, from the code to the sign-out", async () => {
    const { account, providers } = await signingIn();
    const told: unknown[] = [];
    const { viaOf } = await apiWorkspace(url(), opening);
    const sender = await viaOf({ providers, log: entry => told.push(entry) });
    const options = { via: sender };
    const listed = vi.fn<Sender>(sender);
    const standing = async () => (await listProviders({ via: listed })).providers;
    const ended = (state: string) =>
      vi.waitFor(async () => {
        expect(await standing()).toMatchObject([{ attempt: { state } }]);
      }, 10_000);
    expect(await standing()).toEqual([{ ...named, state: "signed_out" }]);

    const { userCode, address, endsAt } = await beginSignIn(providerId, {}, options);
    expect([userCode, address]).toEqual(["CODE-1", "https://auth.openai.com/codex/device"]);
    expect(await standing()).toEqual([{ ...named, state: "signed_out", attempt: { state: "under_way", endsAt } }]);
    account.poll = refused;
    await ended("unavailable");
    account.poll = pending;
    await beginSignIn(providerId, {}, options);
    for (let time = 0; time < 2; time++) {
      expect(await stopSignIn(providerId, {}, options)).toMatchObject({ attempt: { state: "stopped" } });
    }
    await beginSignIn(providerId, {}, options);
    account.poll = confirmed;
    await ended("signed_in");
    expect(await standing()).toMatchObject([{ state: "signed_in" }]);
    expect(await signOut(providerId, {}, options)).toMatchObject({ ...named, state: "signed_out" });

    expect(told).toEqual([
      { level: "info", msg: "sign-in ended", provider: providerId, reason: "unavailable" },
      { level: "info", msg: "sign-in ended", provider: providerId, reason: "stopped" },
      { level: "info", msg: "signed in", provider: providerId },
      { level: "info", msg: "signed out", provider: providerId },
    ]);
    const answers = await Promise.all(listed.mock.results.map(({ value }) => value as Promise<unknown>));
    const text = JSON.stringify([answers, told]);
    expect([...sentinels, "CODE-"].filter(secret => text.includes(secret))).toEqual([]);
  });

  it("begins for nobody who may not operate, nor at a provider that is unknown or has no file", async () => {
    const { account, providers } = await signingIn();
    const unstored = await signingIn({});
    const { viaOf, services } = await apiWorkspace(url(), opening);
    const operating = { ...services.operating, mayOperate: () => Promise.resolve(false) };
    const notOffered = await viaOf({ providers: unstored.providers });
    expect(await listProviders({ via: notOffered })).toEqual({ providers: [{ ...named, state: "not_offered" }] });
    const refused = await viaOf({ providers, operating });
    expect(await refusalOf(listProviders({ via: refused }))).toEqual({ status: 403, code: "forbidden" });
    for (const command of [beginSignIn, stopSignIn, signOut]) {
      expect([
        await refusalOf(command(providerId, {}, { via: refused })),
        await refusalOf(command("somebody", {}, { via: await viaOf({ providers }) })),
        await refusalOf(command(providerId, {}, { via: notOffered })),
      ]).toEqual([{ status: 403, code: "forbidden" }, ...[1, 2].map(() => ({ status: 404, code: "not_found" }))]);
    }
    expect([...account.asked, ...unstored.account.asked]).toEqual([]);
  });
});
