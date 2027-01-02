import type { KnownProvider as PiProvider } from "@earendil-works/pi-ai";
import { getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { CredentialSynchronizationError, type ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import type { KeyedProvider, OwnProvider } from "../driver/contract.js";

import { type KeyAndAddress, ownProvider } from "./own-provider.js";

/** Those of Pi that a key can be given to. */
const known: readonly string[] = [
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "mistral",
  "groq",
  "deepseek",
  "xai",
] satisfies PiProvider[];

const namesOfPi = new Set<string>(getBuiltinProviders());

/** Whether a key can be given to a provider of this ID, which Pi knows if it has no address of its own. */
export const takesProvider = ({ id, address }: { readonly id: string; readonly address: string | null }) =>
  address === null ? known.includes(id) : id.trim() !== "" && !namesOfPi.has(id);

const noKey = { apiKey: { name: "API key", resolve: () => Promise.resolve(undefined) } };

const isOwn = (provider: KeyedProvider): provider is OwnProvider => "address" in provider;

/**
 * Keeps the providers of these IDs from sending, those before too until what is returned is called. Pi would look for
 * another key for one that it knows, so that one gets a lookup that finds none.
 */
function withholding(runtime: ModelRuntime) {
  let withheld: ReadonlySet<string> = new Set();
  return (ids: readonly string[]) => {
    const before = withheld;
    const ofPi = ids.flatMap(id => runtime.getProvider(id) ?? []);
    withheld = new Set(ofPi.map(({ id }) => id));
    for (const provider of ofPi) {
      runtime.registerNativeProvider({ ...provider, auth: noKey });
    }
    return () => {
      for (const id of before) {
        if (!withheld.has(id)) {
          runtime.unregisterProvider(id);
        }
      }
    };
  };
}

/** Replaces the providers that have a key of the host, all of them at once. */
export function keyedProviders(runtime: ModelRuntime) {
  let held = new Map<string, KeyAndAddress>();
  const withhold = withholding(runtime);

  function setOwn(providers: readonly OwnProvider[]) {
    const before = held;
    held = new Map(providers.map(({ id, key, address }) => [id, { key, address }]));
    for (const id of before.keys()) {
      if (!held.has(id)) {
        runtime.unregisterProvider(id);
      }
    }
    for (const provider of providers) {
      runtime.registerNativeProvider(ownProvider(provider, () => held.get(provider.id)));
    }
  }

  return async (providers: readonly KeyedProvider[]) => {
    for (const provider of providers) {
      checkProvider(provider);
    }
    setOwn(providers.filter(isOwn));
    const release = withhold(providers.filter(({ key }) => key === null).map(({ id }) => id));
    const keys = new Map(providers.map(({ id, key }) => [id, key ?? undefined]));
    await Promise.all(known.map(id => giveKey(runtime, id, keys.get(id))));
    // Only now, as until then Pi would find the key of somebody else.
    release();
  };
}

function checkProvider(provider: KeyedProvider) {
  const { id, key } = provider;
  if (key === "") {
    // Pi would look for another one in its place.
    throw new QuasitError(codes.invalid, "No key for the provider " + id);
  }
  if (isOwn(provider) && !provider.address) {
    // The key would go to OpenAI, or to the address before this one.
    throw new QuasitError(codes.invalid, "No address for the provider " + id);
  }
  if (key !== null && !takesProvider({ id, address: isOwn(provider) ? provider.address : null })) {
    throw new QuasitError(codes.invalid, "No provider with a key can have the ID " + id);
  }
}

/** Without a key Pi goes back to what is stored or in the environment. */
async function giveKey(runtime: ModelRuntime, id: string, key: string | undefined) {
  try {
    await (key === undefined ? runtime.removeRuntimeApiKey(id) : runtime.setRuntimeApiKey(id, key));
  } catch (error) {
    // The key has changed by then, and each request looks for it itself. The error holds the key.
    if (!(error instanceof CredentialSynchronizationError)) {
      throw error;
    }
  }
}
