import { expect, test } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { openedSettings, providerOf } from "../../support/settings-api.js";

const own = providerOf();
const known = providerOf({
  ...{ providerId: "openai", address: null, models: [] },
  auth: { secret: "provider-openai", account: null },
});

test("each provider is listed with where it leads, whose key it is and whether it has one", async () => {
  await openedSettings({ providers: [own, known], secrets: ["provider-own"] });
  const { KeyedProviders } = await import("../../../src/settings/keyed/list.js");
  expect(textOf(markup(KeyedProviders, {})).trim()).toBe(
    "own https://models.invalid/v1 team openai OpenAI No key Account not known Add provider",
  );
});

test("the fields offer what has no key yet, show what a task writes and warn of a key in the clear", async () => {
  await openedSettings({ providers: [own, known], secrets: ["provider-own"] });
  const { ProviderFields } = await import("../../../src/settings/keyed/fields.js");
  const { formOf } = await import("../../../src/settings/keyed/form.js");
  const fields = (given: object, opened?: typeof own) => {
    const form = { ...formOf(opened), ...given };
    return markup(ProviderFields, { form, opened, errors: {}, onForm: () => undefined });
  };
  expect(textOf(fields({})).trim()).toBe(
    "Provider Choose one Anthropic Google OpenRouter Mistral Groq DeepSeek xAI Your own",
  );
  expect(fields({ which: "openai" })).toContain('<option value="openai" selected="">OpenAI</option>');
  const inTheClear = "the key crosses the network in the clear";
  const shown = fields({}, own);
  expect(textOf(shown)).toContain("In a task: own/team/gpt-x");
  expect(textOf(shown)).not.toContain(inTheClear);
  expect(textOf(fields({ url: "http://models.invalid/v1" }, own))).toContain(inTheClear);
});
