import { isDeepStrictEqual } from "node:util";

import { type InferenceDriver, type KeyedProvider, takesProvider } from "@quasit/driver-inference";

import { unbounded } from "../../engine/inference-options.js";
import { accessFault } from "../../saved/activate/effect/access.js";
import type { SavedProvider } from "../../saved/activate/settings/form.js";
import { type LiveReads, type LiveSettings, readLive } from "../../saved/install/read.js";
import { keepLooking } from "../keep-looking.js";
import type { LogEntry } from "../log-sink.js";

import { laterMs, pausesMs, safeCode } from "./upkeep.js";

interface Providing {
  readonly reads: LiveReads;
  readonly inference: Partial<Pick<InferenceDriver, "setProviders">>;
  readonly log: (entry: LogEntry) => void;
}

/** The key that the provider may use, and why there is none if that is a problem. Without a value it is none. */
function keyOf(provider: SavedProvider, { held, secrets }: LiveSettings): { key: string | null; problem?: string } {
  if (accessFault(provider, held)) {
    return { key: null };
  }
  const secret = secrets(provider.auth.secret);
  return typeof secret === "string" ? { key: null, problem: secret } : { key: secret.value };
}

/** What can be given of the live settings, and by the IDs of the others why not. */
function keyedProviders(live: LiveSettings) {
  const keyed: KeyedProvider[] = [];
  const problems = new Map<string, string>();
  for (const provider of live.settings.providers) {
    const { id, address, models } = provider;
    // Refused is one that the driver knows itself after a release. It would refuse the whole list for its key.
    const { key, problem } = takesProvider(provider)
      ? keyOf(provider, live)
      : { key: null, problem: "provider_refused" };
    if (problem !== undefined) {
      problems.set(id, problem);
    }
    // Without a key too, so that the driver uses no key of its environment for one of this ID that it knows.
    keyed.push(address === null || key === null ? { id, key } : { id, key, address, models });
  }
  return { keyed, problems };
}

/** Gives the driver what is live, if that is not what it has, and tells once of each provider that is left out. */
function handOverOf({ inference, log }: Omit<Providing, "reads">) {
  /** Not known while a list is being given, or if that failed. */
  let given: readonly KeyedProvider[] | undefined = [];
  let told = new Set<string>();
  return async (live: LiveSettings) => {
    const { keyed, problems } = keyedProviders(live);
    for (const [providerId, code] of problems) {
      if (!told.has(providerId)) {
        log({ level: "error", msg: "provider not given", providerId, code });
      }
    }
    told = new Set(problems.keys());
    if (!isDeepStrictEqual(keyed, given)) {
      given = undefined;
      await inference.setProviders?.(keyed);
      given = keyed;
    }
  };
}

/**
 * Give the inference driver the providers of the live settings with their keys, which is done once this resolves, and
 * again whenever woken. Each time comes after the one before, so the driver ends with the newest ones. Rejects if what
 * is live cannot be read.
 */
export async function keepProviding({ reads, ...giving }: Providing) {
  const handOver = handOverOf(giving);
  const openedWith = await readLive(reads);
  // The first look tries again at once, and tells of it.
  await handOver(openedWith).catch(() => undefined);
  let failures = 0;
  const { look, stop } = keepLooking(async stopping => {
    try {
      await handOver(await readLive(reads));
      failures = 0;
      return unbounded;
    } catch (error) {
      if (failures === 0 && !stopping.aborted) {
        giving.log({ level: "error", msg: "providers not given", code: safeCode(error) });
      }
      failures += 1;
      return pausesMs[failures - 1] ?? laterMs;
    }
  });
  return { look, close: stop };
}
