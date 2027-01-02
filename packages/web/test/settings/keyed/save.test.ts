import { expect, test } from "vitest";

import type { ProviderForm } from "../../../src/settings/keyed/form.js";
import { headsOf } from "../../support/saved-api.js";
import { connectionOf, openedSettings, providerOf } from "../../support/settings-api.js";

const own = providerOf();
const known = providerOf({
  ...{ providerId: "openai", address: null, models: [] },
  auth: { secret: "provider-openai", account: "team" },
});
const model = { key: 1, id: "team/gpt-x", context: "128000", output: "16000", reasoning: false };
const ownForm: ProviderForm = {
  ...{ which: "own", name: "own", url: "https://models.invalid/v1", secret: "", account: "team", models: [model] },
};
const knownForm: ProviderForm = { ...ownForm, which: "openai", name: "", url: "", models: [] };

async function opened(given: Parameters<typeof openedSettings>[0], answer?: () => Response) {
  const server = await openedSettings(given, answer);
  return { server, ...(await import("../../../src/settings/keyed/save.js")) };
}

const setOwn = { op: "setProvider", ...own };
const setKnown = { op: "setProvider", ...known };
const keyOf = (name: string, account = "team") => ({ op: "setSecret", name, account, value: "sk-invented" });

test.each([
  ["one that the server knows", knownForm, undefined, [setKnown, keyOf("provider-openai")]],
  [
    "one's own, its address without the spaces around it",
    { ...ownForm, url: " https://models.invalid/v1 " },
    undefined,
    [setOwn, keyOf("provider-own")],
  ],
  [
    "a known one of another account",
    { ...knownForm, account: "me" },
    known,
    [{ ...setKnown, auth: { ...known.auth, account: "me" } }, keyOf("provider-openai", "me")],
  ],
])("%s is sent with its key", async (_, form, was, changes) => {
  const { server, saveProvider } = await opened({ providers: was ? [was] : [] });
  expect(await saveProvider({ ...form, secret: "sk-invented" }, was)).toMatchObject({ isSaved: true });
  expect(server.sent.map(sent => sent.changes)).toEqual([changes]);
});

test("without a new key the provider alone is sent, with the sizes that are typed", async () => {
  const { server, saveProvider } = await opened({ providers: [own] });
  const models = [
    { ...model, context: "4000", output: "1000", reasoning: true },
    { ...model, key: 2, id: " a " },
  ];
  await saveProvider({ ...ownForm, models }, own);
  expect(server.sent.map(({ changes }) => changes)).toEqual([
    [
      {
        ...setOwn,
        models: [
          { id: "a", contextTokens: 128_000, outputTokens: 16_000, reasoning: false },
          { id: "team/gpt-x", contextTokens: 4_000, outputTokens: 1_000, reasoning: true },
        ],
      },
    ],
  ]);
});

const again = "Type the key again: it was given for another ";

test.each([
  ["another host", { url: "https://other.invalid/v1" }, own, again + "scheme, host or port."],
  ["another path", { url: "https://models.invalid/v2" }, own, undefined],
  ["another account", { account: "me" }, own, again + "account."],
  ["another account of a known one", { ...knownForm, account: "me" }, known, again + "account."],
])("the key is asked for again before anything is sent for %s only if it is new", async (_, typed, was, error) => {
  const { server, saveProvider } = await opened({ providers: [was] });
  const end = await saveProvider({ ...ownForm, ...typed }, was);
  expect(end).toMatchObject(error === undefined ? { isSaved: true } : { errors: { secret: error } });
  expect(server.sent).toHaveLength(error === undefined ? 1 : 0);
});

const noName = "Use no spaces, and no slash without a text on both sides.";

test.each<[Partial<ProviderForm>, Record<string, string>]>([
  [{ which: "" }, { which: "Choose one." }],
  [
    { secret: "", account: "" },
    { secret: "Enter the key.", account: "Enter whose key it is." },
  ],
  [
    { name: "", url: "", models: [] },
    { name: "Enter a name.", url: "Enter a URL.", models: "Add a model." },
  ],
  [{ name: "Team" }, { name: "Use up to 32 small letters, digits and hyphens, and no hyphen at the start." }],
  [{ name: "xai" }, { name: "Choose xAI above instead." }],
  [{ name: "litellm" }, { name: "litellm is there already." }],
  [{ which: "openai" }, { which: "OpenAI is there already." }],
  [{ name: "mail" }, { name: "Connection mail already uses a secret named provider-mail." }],
  [{ url: "https://models.invalid/v 1" }, { url: "Enter a URL without spaces." }],
  [{ models: [{ ...model, id: "gpt x" }] }, { "model/1/id": noName }],
  [{ models: [{ ...model, id: "team//gpt-x" }] }, { "model/1/id": noName }],
  [{ models: [{ ...model, id: "team/" }] }, { "model/1/id": noName }],
  [{ models: [{ ...model, id: " " }] }, { "model/1/id": "Enter a name." }],
  [{ models: [model, { ...model, key: 2 }] }, { "model/2/id": "It is listed twice." }],
  [
    { models: [{ ...model, context: "10000001", output: "0" }] },
    Object.fromEntries(
      ["context", "output"].map(part => ["model/1/" + part, "Enter a whole number from 1 to 10,000,000."]),
    ),
  ],
  [{ models: [{ ...model, output: "128001" }] }, { "model/1/output": "Enter no more than the context." }],
])("of %j nothing is sent", async (typed, errors) => {
  const mail = connectionOf({ auth: { header: "Authorization", secret: "provider-mail", account: "me" } });
  const litellm = providerOf({ providerId: "litellm", auth: { secret: "provider-litellm", account: "me" } });
  const providers = [litellm, { ...known, auth: { ...known.auth, account: "me" } }];
  const { server, saveProvider } = await opened({ connections: [mail], providers });
  expect(await saveProvider({ ...ownForm, secret: "sk-invented", ...typed })).toEqual({ errors });
  expect(server.sent).toEqual([]);
});

const malformed = (pointer: string) => ({ reason: "malformed", pointer });

test.each([
  [
    "name",
    { rejections: [{ code: "provider_refused" }] },
    "The server keeps this name for itself. Choose another one.",
  ],
  ["name", malformed("/changes/0/providerId"), "This is not valid."],
  ["url", malformed("/changes/0/address"), "This is not valid."],
  ["account", malformed("/changes/0/auth/account"), "This is not valid."],
  ["models", malformed("/changes/0/models"), "This is not valid."],
  [
    "secret",
    { reason: "secret_value", pointer: "/changes/1/value" },
    "A value has 1 to 8192 visible ASCII characters, and spaces only between them.",
  ],
  [undefined, { rejections: [{ code: "too_many_providers" }] }, "There are as many providers as there may be."],
])("what the server refuses is told at %s", async (field, details, text) => {
  const { saveProvider } = await opened({}, () => Response.json({ code: "rejected", ...details }, { status: 422 }));
  const end = await saveProvider({ ...ownForm, secret: "sk-invented" });
  expect(end).toEqual(field ? { errors: { [field]: text } } : { errors: {}, refused: text });
});

test("a provider that another window added just so is not added again, as its key can be another", async () => {
  const { server, saveProvider } = await opened({ providers: [own] });
  const end = await saveProvider({ ...ownForm, secret: "sk-invented" });
  expect(end).toEqual({ errors: { name: "own is there already." } });
  expect(server.sent).toEqual([]);
});

test("a provider that changed since its drawer was opened is not written over", async () => {
  const { server, saveProvider } = await opened({ providers: [own] });
  const stored = providerOf({ address: "https://other.invalid/v1" });
  server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), providers: [stored] };
  const end = await saveProvider({ ...ownForm, secret: "sk-invented", url: "https://mine.invalid" }, own);
  expect(end).toEqual({ errors: {}, conflict: { stored } });
});
