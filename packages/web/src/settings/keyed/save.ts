import { type EntryEnd, fieldFinder, saveEntry } from "../../connections/drawer/shared/save.js";
import type { EntryKind } from "../../connections/drawer/shared/use-save.js";

import type { KeyedProvider } from "./entries.js";
import { changesOf, formErrors, formOf, madeOf, modelField, nameOf, type ProviderForm } from "./form.js";

const fieldOf = fieldFinder({ provider_refused: "name" }, { providerId: "name", models: "models" });

const words = {
  provider_refused: "The server keeps this name for itself. Choose another one.",
  too_many_providers: "There are as many providers as there may be.",
};

/** Save the form over the provider as it was opened, or as a new one, with the key that is typed. */
export const saveProvider = (
  form: ProviderForm,
  opened?: KeyedProvider,
  action = "provider",
): Promise<EntryEnd<KeyedProvider>> =>
  saveEntry({
    ...{ action, opened, made: madeOf(form, opened), changes: changesOf(form, opened), fieldOf, words },
    storedIn: ({ providers }) => providers.find(({ providerId }) => providerId === madeOf(form).providerId),
    errorsIn: now => formErrors(form, now, opened),
  });

/** What its drawer does with the form. */
export const providerEntry: EntryKind<ProviderForm, KeyedProvider> = {
  ...{ kind: "provider", formOf, nameOf, save: saveProvider },
  fieldsOf: ({ models }) => [
    ...["which", "name", "url", "secret", "account"],
    ...models.flatMap(model => (["id", "context", "output"] as const).map(part => modelField(model, part))),
    "models",
  ],
  onSaved: ({ name, isNew, say }) => {
    say((isNew ? "Added " : "Saved ") + name + ". Applied at once.");
  },
};
