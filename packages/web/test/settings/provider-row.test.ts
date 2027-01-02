import { expect, test } from "vitest";

import type { ModelProvider } from "@quasit/api/internal";

import { ProviderRow } from "../../src/settings/provider-row.js";
import type { Done } from "../../src/settings/providers.js";
import { markup, textOf } from "../support/markup.js";

const endsAt = new Date(2026, 0, 2, 14, 20).getTime();
const code = { userCode: "CODE-1", address: "https://openai.test/device", endsAt };
const underWay = { state: "under_way", endsAt } as const;

const row = (given: Partial<ModelProvider>, held?: Done) =>
  markup(ProviderRow, { provider: { providerId: "p", name: "Codex", state: "signed_out", ...given }, done: held });

test.each<[string, Partial<ModelProvider>, Done | undefined, RegExp]>([
  ["no file to store it in", { state: "not_offered" }, undefined, /Not offered .*QUASIT_AUTH_PATH/],
  [
    "a damaged file",
    { state: "damaged" },
    undefined,
    /^ Codex Not known Sign in What .* other providers in it are lost/,
  ],
  ["a file nobody can read", { state: "unreadable" }, undefined, /^ Codex Not known The server cannot read/],
  [
    "a code of before",
    { attempt: { ...underWay, endsAt: endsAt + 1 } },
    code,
    /Begin anew Cancel A sign-in is under way until 14:20\. Only the page that began it has its code\. $/,
  ],
  ["no code yet", { attempt: { state: "under_way" } }, undefined, /Begin anew Cancel A sign-in is under way\./],
  [
    "a code that is over",
    { attempt: { state: "expired", endsAt } },
    code,
    /Sign in The sign-in was not finished in time/,
  ],
  ["an end by somebody", { attempt: { state: "stopped" } }, undefined, /The sign-in was stopped/],
  ["a refusal", { attempt: { state: "unavailable" } }, undefined, /refused the sign-in or could not be reached/],
  ["a file that takes nothing", { attempt: { state: "unstored" } }, undefined, /could not store the sign-in/],
])("the row tells of %s", (_, given, held, words) => {
  expect(textOf(row(given, held))).toMatch(words);
});

test("only an address of https is a link, which opens beside the page", () => {
  const linked = (address: string) => /<a [^>]*>/.exec(row({ attempt: underWay }, { ...code, address }))?.[0];
  expect(linked(code.address)).toMatch(/href="https:\/\/openai\.test\/device".*target="_blank"/);
  expect(linked("javascript:alert(1)")).toBeUndefined();
});
