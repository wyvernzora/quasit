import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";

import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { codes } from "@quasit/core";

import type { KeyedProvider, OwnProvider } from "../../src/driver/contract.js";
import { openInferenceDriver } from "../../src/driver/create.js";
import { runtimeFor } from "../../src/pi/backend.js";
import { takesProvider } from "../../src/pi/keyed-providers.js";
import { ownProvider } from "../../src/pi/own-provider.js";
import { answer, classifier, output, query } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";
import { providerServer } from "../support/provider-server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const model = "litellm/team/gpt-x";
const ask = { model, prompt: "go", outputSchema: output };

const own = (address: string, key: string): OwnProvider => ({
  ...{ id: "litellm", address, key },
  models: [{ id: "team/gpt-x", contextTokens: 128_000, outputTokens: 16_000, reasoning: true }],
});

async function opened(authPath?: string) {
  const driver = await openInferenceDriver(authPath ? { authPath } : {});
  onTestFinished(() => driver.close());
  return driver;
}

function credentialFile(text: string) {
  const root = mkdtempSync(join(tmpdir(), "quasit-keys-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "auth.json");
  writeFileSync(path, text, { mode: 0o600 });
  return path;
}

/** Stands for OpenAI itself, whose address is not ours to choose. */
function openaiKeys() {
  const keys: (string | null)[] = [];
  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) => {
    expect(new URL(url).host).toBe("api.openai.com");
    keys.push(new Headers(init?.headers).get("authorization"));
    return Promise.resolve(Response.json({ error: { message: "no" } }, { status: 400 }));
  });
  return keys;
}

const askOpenai = { model: "openai/gpt-4.1", prompt: "go" };

test("a provider that is set while the driver runs serves tasks until it is taken out", async () => {
  const { address, seen } = await providerServer();
  const driver = await opened();
  const payload = { model, instructions: "Classify the ticket topic.", reasoningEffort: "low" };
  const { evaluate } = evaluatorFor(driver, [{ ...classifier, artifact: { version: 1, payload } }]);
  await expect(evaluate("classify", query)).rejects.toMatchObject({ code: codes.unavailable });

  await driver.setProviders([own(address, "key-one")]);
  expect(driver.models.map(({ id }) => id)).toContain(model);
  await expect(evaluate("classify", query)).resolves.toEqual(answer);
  expect(seen).toMatchObject([{ path: "/v1/chat/completions", body: { model: "team/gpt-x" } }]);
  expect(seen[0]?.body).not.toHaveProperty("store");

  await driver.setProviders([]);
  await expect(evaluate("classify", query)).rejects.toMatchObject({ code: codes.unavailable });
  await expect(driver.run(ask)).rejects.toMatchObject({ code: codes.unavailable });
  expect(seen).toHaveLength(1);
});

test("an open session sends a new key to its new address alone, and nothing once the provider is taken out", async () => {
  const before = await providerServer();
  const after = await providerServer();
  const driver = await opened();
  await driver.setProviders([own(before.address, "key-one")]);
  const session = await driver.createSession({ model });
  await session.prompt(ask);
  await driver.setProviders([own(after.address, "key-two")]);
  await session.prompt(ask);
  expect(before.keys()).toEqual(["Bearer key-one"]);
  expect(after.keys()).toEqual(["Bearer key-two"]);

  await driver.setProviders([]);
  await expect(session.prompt(ask)).rejects.toMatchObject({ code: codes.provider });
  expect([...before.seen, ...after.seen]).toHaveLength(2);
});

test("without its own key nothing is sent to an address, whatever keys the process has", async () => {
  vi.stubEnv("OPENAI_API_KEY", "key-of-the-process");
  const { address, seen } = await providerServer();
  const pi = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null });
  pi.registerNativeProvider(ownProvider(own(address, "unused"), () => undefined));
  const driver = runtimeFor(pi, undefined);
  onTestFinished(() => driver.close());
  await expect(driver.run(ask)).rejects.toMatchObject({ code: codes.provider });
  expect(seen).toEqual([]);
});

test("an address gets nothing of the process's own account at OpenAI", async () => {
  vi.stubEnv("OPENAI_ORG_ID", "org-of-the-process");
  vi.stubEnv("OPENAI_PROJECT_ID", "project-of-the-process");
  vi.stubEnv("OPENAI_API_KEY", "key-of-the-process");
  vi.stubEnv("OPENAI_ADMIN_KEY", "admin-key-of-the-process");
  const { address, seen, keys } = await providerServer();
  const driver = await opened();
  await driver.setProviders([own(address, "key-one")]);
  await driver.run(ask);
  expect(keys()).toEqual(["Bearer key-one"]);
  expect(JSON.stringify(seen)).not.toContain("of-the-process");
});

test("a key is sent as it is written", async () => {
  const marker = join(tmpdir(), "quasit-key-ran-" + String(process.pid));
  const { address, keys } = await providerServer();
  const driver = await opened();
  for (const key of ["$HOME", "!touch " + marker]) {
    await driver.setProviders([own(address, key)]);
    await driver.run(ask);
  }
  expect(keys()).toEqual(["Bearer $HOME", "Bearer !touch " + marker]);

  const known = openaiKeys();
  await driver.setProviders([{ id: "openai", key: "!touch " + marker }]);
  await expect(driver.run(askOpenai)).rejects.toMatchObject({ code: codes.provider });
  expect(known).toEqual(["Bearer !touch " + marker]);
  expect(existsSync(marker)).toBe(false);
});

test.each([400, 401, 503])("a key that the provider quotes in an error %i is not kept", async status => {
  let asked = 0;
  const { address } = await providerServer(({ headers }, response) => {
    asked += 1;
    // The second answer ends the retries of a 503.
    const error = { error: { message: "No " + String(headers.authorization), code: headers.authorization } };
    response.writeHead(asked === 1 ? status : 400, { "content-type": "application/json" }).end(JSON.stringify(error));
  });
  const driver = await opened();
  await driver.setProviders([own(address, "key-quoted")]);
  const updates: unknown[] = [];
  const failure: unknown = await driver
    .run({ ...ask, onUpdate: update => updates.push(update) })
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: codes.provider });
  expect(asked).toBe(status === 503 ? 2 : 1);
  expect(inspect([failure, updates], { depth: null, showHidden: true })).not.toContain("key-quoted");
});

test("keys and what is stored stay apart", async () => {
  const entry = (key: string) => ({ type: "api_key", key });
  const text = JSON.stringify({ litellm: entry("stored-own"), openai: entry("stored-known") });
  const authPath = credentialFile(text);
  const { address, keys } = await providerServer();
  const known = openaiKeys();
  const fetchOpenai = globalThis.fetch;
  const driver = await opened(authPath);
  const askKnown = () => expect(driver.run(askOpenai)).rejects.toMatchObject({ code: codes.provider });
  await askKnown();
  await driver.setProviders([own(address, "given-own"), { id: "openai", key: "given-known" }]);
  await askKnown();
  vi.unstubAllGlobals();
  await driver.run(ask);
  vi.stubGlobal("fetch", fetchOpenai);
  await driver.setProviders([]);
  await askKnown();
  expect(keys()).toEqual(["Bearer given-own"]);
  expect(known).toEqual(["Bearer stored-known", "Bearer given-known", "Bearer stored-known"]);
  expect(readFileSync(authPath, "utf8")).toBe(text);
});

test("one that is known and has no key to use sends nothing until it has one or is taken out", async () => {
  vi.stubEnv("OPENAI_API_KEY", "key-of-the-process");
  const known = openaiKeys();
  const driver = await opened();
  const askWith = async (list: readonly KeyedProvider[]) => {
    await driver.setProviders(list);
    await expect(driver.run(askOpenai)).rejects.toMatchObject({ code: codes.provider });
    return known.length;
  };
  expect(await askWith([{ id: "openai", key: "given" }])).toBe(1);
  expect(await askWith([{ id: "openai", key: null }])).toBe(1);
  expect(await askWith([{ id: "openai", key: "given-again" }])).toBe(2);
  expect(await askWith([{ id: "openai", key: null }])).toBe(2);
  expect(await askWith([])).toBe(3);
  expect(known).toEqual(["Bearer given", "Bearer given-again", "Bearer key-of-the-process"]);
});

test("any other provider can be kept from sending too, and an ID without one is no hindrance", async () => {
  vi.stubEnv("CEREBRAS_API_KEY", "key-of-the-process");
  const { address, keys } = await providerServer();
  const driver = await opened();
  const cerebras = driver.models.find(({ id }) => id.startsWith("cerebras/"));
  const sent = vi.fn(() => Promise.resolve(Response.json({}, { status: 400 })));
  const askWith = async (list: readonly KeyedProvider[]) => {
    await driver.setProviders(list);
    vi.stubGlobal("fetch", sent);
    await expect(driver.run({ model: cerebras?.id ?? "", prompt: "go" })).rejects.toMatchObject({
      code: codes.provider,
    });
    vi.unstubAllGlobals();
    return sent.mock.calls.length;
  };
  expect(await askWith([])).toBe(1);
  expect(await askWith(["cerebras", "litellm"].map(id => ({ id, key: null })))).toBe(1);
  await driver.setProviders([own(address, "key-one")]);
  await driver.run(ask);
  expect(keys()).toEqual(["Bearer key-one"]);
});

test("one of one's own can have a name that every object has", async () => {
  const { address, keys } = await providerServer();
  const driver = await opened(credentialFile("{}"));
  await driver.setProviders([{ ...own(address, "key-one"), id: "constructor" }]);
  await driver.run({ ...ask, model: "constructor/team/gpt-x" });
  expect(keys()).toEqual(["Bearer key-one"]);
});

test("the size of a model is that of its provider", () => {
  const [known] = ownProvider(own("http://127.0.0.1:9/v1", "key"), () => undefined).getModels();
  expect(known).toMatchObject({ contextWindow: 128_000, maxTokens: 16_000, reasoning: true });
});

test("a key is taken while the credential file is damaged", async () => {
  const driver = await opened(credentialFile("damaged"));
  const known = openaiKeys();
  await driver.setProviders([{ id: "openai", key: "given-known" }]);
  await expect(driver.run(askOpenai)).rejects.toMatchObject({ code: codes.provider });
  expect(known).toEqual(["Bearer given-known"]);
});

const elsewhere = { address: "http://127.0.0.1:9/v1", models: [] };

test.each<[string, KeyedProvider]>([
  ["the sign-in", { id: "openai-codex", key: "key" }],
  ["an address under the name of the sign-in", { id: "openai-codex", key: "key", ...elsewhere }],
  ["an address under another name of Pi's", { id: "cerebras", key: "key", ...elsewhere }],
  ["a name that is not known", { id: "elsewhere", key: "key" }],
  ["an empty key", { id: "openai", key: "" }],
  ["an empty address", { id: "own", key: "key", address: "", models: [] }],
  ["a blank name of one's own", { id: " ", key: "key", ...elsewhere }],
])("a list with %s is refused whole", async (_, refused) => {
  const { address, keys } = await providerServer();
  const driver = await opened();
  await driver.setProviders([own(address, "key-one")]);
  await expect(driver.setProviders([own(address, "key-two"), refused])).rejects.toMatchObject({ code: codes.invalid });
  await driver.run(ask);
  expect(keys()).toEqual(["Bearer key-one"]);
});

test("no provider with an address can have an ID that Pi uses", async () => {
  const runtime = await ModelRuntime.create({ modelsPath: null, credentials: new InMemoryCredentialStore() });
  const ids = runtime.getProviders().map(({ id }) => id);
  expect(ids).toContain("google-ai-ultra");
  expect(ids.filter(id => takesProvider({ id, address: "http://127.0.0.1:9/v1" }))).toEqual([]);
});
