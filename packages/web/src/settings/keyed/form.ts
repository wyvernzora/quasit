import type { LiveSettings, SettingsChangeRequest } from "@quasit/api/internal";

import { errorsOf, type FieldErrors } from "../../connections/drawer/shared/field.js";
import {
  addressError,
  movedError,
  providerUser,
  type SecretUser,
  secretUsers,
  takenError,
} from "../../connections/drawer/shared/secret.js";

import { type KeyedProvider, knownProviders, titleOf } from "./entries.js";

/** A model of a provider of one's own, as it is typed. */
export interface ModelForm {
  /** Tells it from the others of the form, whatever is typed or removed. */
  readonly key: number;
  readonly id: string;
  readonly context: string;
  readonly output: string;
  readonly reasoning: boolean;
}

/** What `which` is of a provider with an address of its own. */
export const ownProvider = "own";

/** The drawer's form. The key typed is kept in it until it is saved or the drawer is left, and nowhere else. */
export interface ProviderForm {
  /** The ID of one that the server knows, `ownProvider`, or empty until one is chosen. */
  readonly which: string;
  readonly name: string;
  readonly url: string;
  /** The key that is typed. */
  readonly secret: string;
  /** Whose key it is. */
  readonly account: string;
  readonly models: readonly ModelForm[];
}

/** The form's models with another one, of the size that most have. */
export const withModel = (models: readonly ModelForm[]): readonly ModelForm[] => [
  ...models,
  {
    key: Math.max(0, ...models.map(({ key }) => key)) + 1,
    ...{ id: "", context: "128000", output: "16000", reasoning: false },
  },
];

/** The form of a provider as it is, without its key, which nobody can read, or of a new one. */
export function formOf(stored?: KeyedProvider): ProviderForm {
  const nothing = { which: "", name: "", url: "", secret: "", account: "", models: withModel([]) };
  if (!stored) {
    return nothing;
  }
  const { providerId, address, auth, models } = stored;
  const account = auth.account ?? "";
  if (address === null) {
    return { ...nothing, which: providerId, account };
  }
  const typed = models.map(({ id, contextTokens, outputTokens, reasoning }, key) => ({
    ...{ key, id, context: String(contextTokens), output: String(outputTokens), reasoning },
  }));
  return { ...nothing, which: ownProvider, name: providerId, url: address, account, models: typed };
}

export const isOwn = ({ which }: ProviderForm) => which === ownProvider;

/** What the tasks write before the name of a model. */
export const providerIdOf = (form: ProviderForm) => (isOwn(form) ? form.name : form.which);

/** In words, for what is told of it. */
export const nameOf = (form: ProviderForm) => titleOf(providerIdOf(form));

const modelOf = ({ id, context, output, reasoning }: ModelForm) => ({
  ...{ id: id.trim(), contextTokens: Number(context), outputTokens: Number(output), reasoning },
});

/** The provider that the form makes of `opened`, or of none, its models in the order in which the server lists them. */
export function madeOf(form: ProviderForm, opened?: KeyedProvider): KeyedProvider {
  const providerId = providerIdOf(form);
  const models = form.models.map(modelOf).sort((one, other) => (one.id < other.id ? -1 : 1));
  return {
    providerId,
    ...(isOwn(form) ? { address: form.url.trim(), models } : { address: null, models: [] }),
    auth: { secret: opened?.auth.secret ?? "provider-" + providerId, account: form.account || null },
  };
}

/** That provider, and its key if one is typed. */
export function changesOf(form: ProviderForm, opened?: KeyedProvider): SettingsChangeRequest["changes"] {
  const provider = madeOf(form, opened);
  const { secret: name, account } = provider.auth;
  const { secret: value } = form;
  return [{ op: "setProvider", ...provider }, ...(value ? [{ op: "setSecret" as const, name, account, value }] : [])];
}

/** Why the key that `opened` has cannot be kept, if it cannot. */
export const keyMovedError = (form: ProviderForm, users: readonly SecretUser[], opened?: KeyedProvider) =>
  opened && form.secret === ""
    ? movedError({ noun: "key", users, was: providerUser(opened), made: providerUser(madeOf(form, opened)) })
    : undefined;

/** Why a provider of one's own cannot be called so. Which other names the server keeps for itself only it can tell. */
function nameError(name: string) {
  if (name === "") {
    return "Enter a name.";
  }
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) {
    return "Use up to 32 small letters, digits and hyphens, and no hyphen at the start.";
  }
  return knownProviders.has(name) ? "Choose " + titleOf(name) + " above instead." : undefined;
}

/** Why a new provider cannot have its ID: one that is there would be written over, or another secret would. */
function idTakenError(form: ProviderForm, { providers }: LiveSettings, users: readonly SecretUser[]) {
  const made = madeOf(form);
  if (providers.some(({ providerId }) => providerId === made.providerId)) {
    return titleOf(made.providerId) + " is there already.";
  }
  return takenError(made.auth.secret, users);
}

/** The driver sends the address as it is written, so the server takes none with a space in it. */
const spacedError = (url: string) => (/\s/.test(url.trim()) ? "Enter a URL without spaces." : undefined);

/** Why a model cannot be called so. A task could not name it. */
function modelNameError(id: string) {
  if (id === "") {
    return "Enter a name.";
  }
  const isNamed = /^[^/\s\p{Cc}]+(?:\/[^/\s\p{Cc}]+)*$/u.test(id);
  return isNamed ? undefined : "Use no spaces, and no slash without a text on both sides.";
}

const mostTokens = 10_000_000;

const isCount = (text: string) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= mostTokens;

/** The key of a field of a model in the form. */
export const modelField = ({ key }: ModelForm, part: "id" | "context" | "output") => `model/${String(key)}/${part}`;

function modelErrors(model: ModelForm, models: readonly ModelForm[]): FieldErrors {
  const { context, output } = model;
  const id = model.id.trim();
  const isTwice = models.find(other => other.id.trim() === id) !== model;
  const noCount = "Enter a whole number from 1 to " + mostTokens.toLocaleString("en-GB") + ".";
  const outputError = Number(output) > Number(context) ? "Enter no more than the context." : undefined;
  return {
    [modelField(model, "id")]: modelNameError(id) ?? (isTwice ? "It is listed twice." : undefined),
    [modelField(model, "context")]: isCount(context) ? undefined : noCount,
    [modelField(model, "output")]: isCount(output) ? outputError : noCount,
  };
}

/** What only a provider of one's own has. */
const ownErrors = ({ name, url, models }: ProviderForm, taken: string | undefined): FieldErrors => ({
  name: nameError(name) ?? taken,
  url: spacedError(url) ?? addressError(url.trim()),
  models: models.length === 0 ? "Add a model." : undefined,
  ...Object.fromEntries(models.flatMap(model => Object.entries(modelErrors(model, models)))),
});

/** A key needs to be said whose it is. That of one whose account was never known can only be told with the key. */
const isAccountLeftOut = ({ account, secret }: ProviderForm, opened?: KeyedProvider) =>
  account === "" && (secret !== "" || opened?.auth.account !== null);

/** What is refused before anything is sent: what is left out, and what the server could not tell of. */
export function formErrors(form: ProviderForm, now: LiveSettings, opened?: KeyedProvider) {
  if (form.which === "") {
    return errorsOf({ which: "Choose one." });
  }
  const users = secretUsers(now);
  const taken = opened ? undefined : idTakenError(form, now, users);
  return errorsOf({
    ...(isOwn(form) ? ownErrors(form, taken) : { which: taken }),
    secret: opened || form.secret !== "" ? keyMovedError(form, users, opened) : "Enter the key.",
    account: isAccountLeftOut(form, opened) ? "Enter whose key it is." : undefined,
  });
}
