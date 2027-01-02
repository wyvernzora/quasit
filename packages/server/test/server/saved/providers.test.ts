import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import type { Sender } from "@quasit/api";
import { createInferenceDriver, type InferenceDriverOptions } from "@quasit/driver-inference";

import { providerServer, submit } from "../../../../driver-inference/test/support/provider-server.js";
import { decodeSettings, encodeSettings, type SettingsBytes } from "../../../dist/saved/activate/settings/form.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { changed, published, saved, started } from "../../support/saved/commands.js";
import { inferenceTask } from "../../support/saved/run-host.js";
import {
  endLockSession,
  endOf,
  openedServer,
  ownDatabase,
  placesOfRuns,
  quietInference,
} from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 60_000 });

type Given = Parameters<Awaited<ReturnType<typeof createInferenceDriver>>["setProviders"]>[0];

/** The driver of the executable, with what it was last given and how many requests wait for a session. */
function watchedInference() {
  const seen = { given: [] as string[], waiting: () => 0 };
  const inference = async (options: InferenceDriverOptions) => {
    const driver = await createInferenceDriver(options);
    const give = driver.setProviders.bind(driver);
    seen.waiting = () => driver.stats().waiting;
    return Object.assign(driver, {
      setProviders: async (providers: Given) => {
        await give(providers);
        seen.given = providers.map(({ id, key: given }) => (given === null ? `${id} without a key` : id));
      },
    });
  };
  return { seen, inference };
}

const account = "the team";
const own = (address: string, providerId = "own") => ({
  ...{ op: "setProvider", providerId, address },
  models: [{ id: "team/model", contextTokens: 128_000, outputTokens: 16_000, reasoning: false }],
  auth: { secret: `provider-${providerId}`, account },
});
const key = (value: string, providerId = "own") => ({
  ...{ op: "setSecret", name: `provider-${providerId}`, account, value },
});
const clerk = inferenceTask("clerk", "own/team/model");
const ask = (via: Sender) => started(via, { kind: "task", taskId: taskIdOf("clerk"), input: {} });

/** How a run ends that names a model of no provider. */
const unknownModel = { status: "ERROR", root: { status: "failed", error: "unavailable" } };

/** Every row of the database as text, the sealed values and what the library stores included. */
async function storedText(db: Queryable) {
  const { rows } = await db.query(
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
  );
  const texts = (rows as { readonly name: string }[]).map(async ({ name }) => {
    const stored = await db.query(`SELECT string_agg(one::text, ' ') AS text FROM ${name} AS one`);
    return (stored.rows[0] as { readonly text: string | null }).text ?? "";
  });
  return (await Promise.all(texts)).join("\n");
}

const hex = (text: string) => Buffer.from(text).toString("hex");

it("has runs ask a provider with its key, with another one once it is replaced, and not without it", async () => {
  const { url, db } = await ownDatabase();
  const provider = await providerServer();
  const { seen, inference } = watchedInference();
  const { via: sender, log } = await openedServer(url, { inference });
  const answers: unknown[] = [];
  const via: Sender = async (path, request) => {
    const body = await sender(path, request);
    answers.push(body);
    return body;
  };
  await saved(via, [clerk]);
  await published(via);
  expect(await endOf(url, await ask(via))).toMatchObject(unknownModel);

  await changed(via, [own(provider.address), key("fake-key-one")]);
  expect(await endOf(url, await ask(via))).toMatchObject({ status: "SUCCESS", root: { status: "succeeded" } });
  await changed(via, [key("fake-key-two")]);
  expect(await endOf(url, await ask(via))).toMatchObject({ status: "SUCCESS" });
  expect(provider.keys()).toEqual(["Bearer fake-key-one", "Bearer fake-key-two"]);

  await changed(via, [{ op: "deleteSecret", name: "provider-own" }]);
  expect(await endOf(url, await ask(via))).toMatchObject(unknownModel);
  await changed(via, [key("fake-key-two")]);
  expect(await endOf(url, await ask(via))).toMatchObject({ status: "SUCCESS" });
  await changed(via, [{ op: "removeProvider", providerId: "own" }], "restrict");
  expect(await endOf(url, await ask(via))).toMatchObject(unknownModel);
  expect(seen.given).toEqual([]);
  expect(provider.seen).toHaveLength(3);

  const stored = await storedText(db);
  expect(stored).toContain(hex(account));
  for (const value of ["fake-key-one", "fake-key-two"]) {
    for (const text of [value, hex(value)]) {
      expect(stored).not.toContain(text);
      expect(JSON.stringify([answers, log])).not.toContain(text);
    }
  }
});

it("has a run that waits at a restart ask its provider, which was given before", async () => {
  const { url, db } = await ownDatabase();
  let isSilent = true;
  const provider = await providerServer((...request) => {
    if (!isSilent) {
      submit(...request);
    }
  });
  const { seen, inference } = watchedInference();
  const opened = await openedServer(url, { inference, graceMs: 0 });
  await changed(opened.via, [own(provider.address), key("fake-key")]);
  await saved(opened.via, [clerk]);
  await published(opened.via);
  for (let run = 0; run < placesOfRuns; run++) {
    await ask(opened.via);
  }
  const sessions = 8;
  await vi.waitFor(() => {
    expect([provider.seen.length, seen.waiting()]).toEqual([sessions, placesOfRuns - sessions]);
  }, 10_000);
  // It has no place, so nothing of it has begun.
  const waiting = await ask(opened.via);
  await opened.server.close();
  // As the end of its process does, for which a server that left a run keeps the lock.
  await db.query(endLockSession);

  isSilent = false;
  await openedServer(url, { inference: watchedInference().inference });
  expect(await endOf(url, waiting)).toMatchObject({ status: "SUCCESS" });
  expect(provider.keys()).toEqual(Array.from({ length: sessions + 1 }, () => "Bearer fake-key"));
});

it("opens without the providers that cannot be given, tells of each, and gives the others", async () => {
  const { url, db } = await ownDatabase();
  const provider = await providerServer();
  const first = await openedServer(url);
  const changes = ["damaged", "taken", "own"].flatMap(id => [own(provider.address, id), key(`fake-key-${id}`, id)]);
  await changed(first.via, [
    ...changes,
    { ...own(provider.address, "openai"), address: null, models: [], auth: { secret: "x", account: null } },
    { ...key("fake"), name: "x", account: null },
  ]);
  await saved(first.via, [clerk]);
  await published(first.via);
  await first.server.close();
  await db.query(`UPDATE quasit_secrets SET value = (SELECT value FROM quasit_secrets WHERE name = 'provider-own')
    WHERE name = 'provider-damaged'`);
  // As if the driver of a later release knew one of this ID itself.
  const live = `id = (SELECT settings_id FROM quasit_activation JOIN quasit_workspace ON live_activation = id)`;
  const { rows } = await db.query(`SELECT policy AS bytes, digest FROM quasit_settings_version WHERE ${live}`);
  const settings = decodeSettings(rows[0] as SettingsBytes);
  const providers = settings.providers.map(one => (one.id === "taken" ? { ...one, id: "groq" } : one));
  const { bytes, digest } = encodeSettings({ ...settings, providers });
  await db.query(`UPDATE quasit_settings_version SET policy = $1, digest = $2 WHERE ${live}`, [bytes, digest]);

  const { seen, inference } = watchedInference();
  const { via, log } = await openedServer(url, { inference });
  expect(seen.given).toEqual(["damaged without a key", "groq without a key", "openai without a key", "own"]);
  const lines = () => log.filter(({ providerId }) => providerId !== undefined);
  const told = [
    { level: "error", msg: "provider not given", providerId: "damaged", code: "secret_unreadable" },
    { level: "error", msg: "provider not given", providerId: "groq", code: "provider_refused" },
  ];
  expect(lines()).toEqual(told);
  await changed(via, [key("fake-key-damaged", "damaged")]);
  await vi.waitFor(() => {
    expect(seen.given).toEqual(["damaged", "groq without a key", "openai without a key", "own"]);
  }, 10_000);
  expect(await endOf(url, await ask(via))).toMatchObject({ status: "SUCCESS" });
  expect(provider.keys()).toEqual(["Bearer fake-key-own"]);
  expect(lines()).toEqual(told);
});

it("gives one list after the other, the newest last, and again what the driver did not take", async () => {
  const { url } = await ownDatabase();
  const first = await openedServer(url);
  await changed(first.via, [own("http://127.0.0.1:9/v1"), key("fake-key-one")]);
  await first.server.close();

  const keys: string[] = [];
  const underWay = { now: 0, most: 0 };
  const setProviders = async (providers: Given) => {
    underWay.now += 1;
    underWay.most = Math.max(underWay.most, underWay.now);
    const text = providers.map(provider => provider.key).join();
    keys.push(text);
    await sleep(300);
    underWay.now -= 1;
    if (keys.length < 3) {
      throw new Error("It quotes " + text);
    }
  };
  const inference = () => Promise.resolve({ ...quietInference(), setProviders });
  const { via, log } = await openedServer(url, { inference });
  await vi.waitFor(() => {
    expect(keys).toHaveLength(3);
  }, 10_000);
  await changed(via, [key("fake-key-two")]);
  await changed(via, [key("fake-key-three")]);
  await vi.waitFor(() => {
    expect(keys.at(-1)).toBe("fake-key-three");
  }, 10_000);
  expect(keys.slice(0, 3)).toEqual(["fake-key-one", "fake-key-one", "fake-key-one"]);
  expect(underWay.most).toBe(1);
  expect(log).toEqual([{ level: "error", msg: "providers not given", code: "internal" }]);
});
