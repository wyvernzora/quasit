import { assert, expect, onTestFinished, test, vi } from "vitest";

import { createInferenceDriver } from "../../packages/driver-inference/dist/index.js";
import { credentials } from "../../packages/driver-inference/test/support/codex/runtime.js";
import {
  codexAccount,
  confirmed,
  refused,
  sentinels,
} from "../../packages/driver-inference/test/support/codex/sign-in.js";
import { providerServer } from "../../packages/driver-inference/test/support/provider-server.js";
import { taskIdOf } from "../../packages/server/test/support/saved/by-name.js";
import { published, saved, started } from "../../packages/server/test/support/saved/commands.js";
import { inferenceTask } from "../../packages/server/test/support/saved/run-host.js";
import { endOf } from "../../packages/server/test/support/server/saved.js";
import { markup, textOf } from "../../packages/web/test/support/markup.js";

import { openedConsole } from "./opened-console.js";

test("an open page can change the settings after a restart", { timeout: 60_000 }, async () => {
  const { restart } = await openedConsole();
  const { changeSettings } = await import("../../packages/web/src/saved/command.js");
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const stop = settings.subscribe(() => undefined);
  const shown = () => vi.waitFor(() => settings.snapshot().value ?? expect.fail("The settings are not read"), 10_000);
  const server = {
    op: "setServer",
    limits: {},
    captureConversation: false,
    maxSessions: 3,
    failureTaskId: null,
  } as const;
  const change = { intent: "configure" as const, changes: [server] };
  const before = await shown();

  await restart();
  const first = await changeSettings("server", before, change);
  expect(first).toMatchObject({
    state: "refused",
    error: { details: { failed: { precondition: "ownerGeneration" } } },
  });
  expect(await changeSettings("server", await shown(), change)).toMatchObject({ state: "completed" });
  stop();
});

test("a person signs in to a provider, sees it done and signs out", { timeout: 60_000 }, async () => {
  const account = codexAccount(globalThis.fetch);
  vi.stubGlobal("fetch", account.fetch);
  const { authPath } = credentials();
  const log: unknown[] = [];
  await openedConsole({
    log: entry => log.push(entry),
    inference: options => createInferenceDriver({ ...options, authPath }),
  });
  const { SettingsView } = await import("../../packages/web/src/settings/view.js");
  // Under the sign-in are the providers with a key, which this test does not read.
  const screen = () => textOf(markup(SettingsView, {})).replace("Reading the settings… ", "");
  expect(screen()).toContain("Model providers");
  const { providers, signIn, signOut } = await import("../../packages/web/src/settings/providers.js");
  onTestFinished(providers.subscribe(() => undefined));
  const shows = (words: RegExp) =>
    vi.waitFor(() => {
      expect(screen()).toMatch(words);
    }, 10_000);
  await shows(/OpenAI Codex Signed out Sign in $/);

  await signIn("openai-codex");
  await shows(/Cancel CODE-1 Copy .*auth\.openai\.com\/codex\/device.* until \d\d:\d\d\./);
  account.poll = confirmed;
  await shows(/Signed in Sign in again Sign out The sign-in is done\./);
  expect(screen()).not.toContain("CODE-1");
  const reach = globalThis.fetch;
  const withoutList: typeof fetch = (input, init) =>
    input === "/v2/providers" ? Promise.reject(new Error("Gone")) : reach(input, init);
  vi.stubGlobal("fetch", withoutList);
  await signOut("openai-codex");
  expect(screen()).toMatch(/Gone.* Signed out Sign in The sign-out is done\. $/);
  vi.stubGlobal("fetch", reach);
  account.code = refused;
  await signIn("openai-codex");
  expect(screen()).toMatch(/Signed out Sign in The provider refused the sign-in or could not be reached\. $/);

  const ended = log.filter(entry => JSON.stringify(entry).includes("openai-codex"));
  expect(ended).toMatchObject([{ msg: "signed in" }, { msg: "signed out" }, { msg: "sign-in ended" }]);
  const told = JSON.stringify(log);
  expect([...sentinels, "CODE-1"].filter(secret => told.includes(secret))).toEqual([]);
});

test("a person adds a provider with a key, and a task asks its model", { timeout: 60_000 }, async () => {
  const provider = await providerServer();
  const log: unknown[] = [];
  const { url, via } = await openedConsole({ log: entry => log.push(entry), inference: createInferenceDriver });
  await saved(via, [inferenceTask("clerk", "litellm/team/gpt-x")]);
  await published(via);
  const { settings } = await import("../../packages/web/src/saved/settings.js");
  const { live } = await import("../../packages/web/src/saved/members.js");
  for (const store of [settings, live]) {
    onTestFinished(store.subscribe(() => undefined));
    await vi.waitFor(() => {
      expect(store.snapshot().value).toBeDefined();
    }, 10_000);
  }
  const { KeyedProviders } = await import("../../packages/web/src/settings/keyed/list.js");
  const { ProviderDrawer } = await import("../../packages/web/src/settings/keyed/drawer.js");
  const { formOf } = await import("../../packages/web/src/settings/keyed/form.js");
  const { saveProvider } = await import("../../packages/web/src/settings/keyed/save.js");
  const { askersText, removeProvider } = await import("../../packages/web/src/settings/keyed/remove.js");

  const { models, ...nothing } = formOf();
  const typed = { which: "own", name: "litellm", url: provider.address, secret: "sk-invented", account: "team" };
  const form = { ...nothing, ...typed, models: models.map(model => ({ ...model, id: "team/gpt-x" })) };
  expect(await saveProvider(form)).toMatchObject({ isSaved: true });
  const runId = await started(via, { kind: "task", taskId: taskIdOf("clerk"), input: {} });
  expect(await endOf(url, runId)).toMatchObject({ status: "SUCCESS", root: { status: "succeeded" } });
  expect(provider.keys()).toEqual(["Bearer sk-invented"]);

  const [opened] = settings.snapshot().value?.providers ?? [];
  assert(opened);
  const list = markup(KeyedProviders, {});
  expect(textOf(list)).toContain("litellm " + provider.address + " team");
  const drawer = markup(ProviderDrawer, { opened, onClose: () => undefined });
  expect(drawer).toContain("Leave empty to keep the key");
  expect(list + drawer + JSON.stringify([settings.snapshot(), log])).not.toContain("sk-invented");

  expect(askersText(opened, live.snapshot())).toBe("Used by clerk. Their runs will fail.");
  expect(await removeProvider(opened)).toMatchObject({ state: "completed" });
  expect(settings.snapshot().value).toMatchObject({ providers: [], secrets: [] });
});
