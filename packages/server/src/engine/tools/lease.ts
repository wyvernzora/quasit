import { codes, type HostTool, type Json, type LeaseStore, QuasitError, ToolError } from "@quasit/core";

/** The tools' own bounds, so the engine refuses a call outside them as `invalid` before the store sees it. */
const key = { type: "string", minLength: 1, maxLength: 512 };
const keys = { type: "array", maxItems: 1000, items: key };
const value = { description: "Any JSON value, returned instead of the key when the entry is claimed" };
const entry = { type: "object", properties: { key, value }, required: ["key"], additionalProperties: false };
const ttlSeconds = { type: "integer", minimum: 1, maximum: 604800, description: "How long a won key stays held" };
const limit = { type: "integer", minimum: 0, maximum: 1000, description: "At most this many entries win" };
const entries = { type: "array", maxItems: 1000, items: entry };
const claimed = { type: "array", description: "The values of the entries won, in entry order" };

export const claimContract = {
  name: "lease/claim",
  description:
    "Claim work so that no other run takes it at the same time: tries the entries in order and returns the value, " +
    "or else the key, of each entry whose key nobody held, up to limit (default: all). A won key stays held until " +
    "lease/release or until ttlSeconds have passed, and nothing else ends it, not even the run ending or failing, so " +
    "choose a time-to-live longer than the longest run that works on the item.",
  input: {
    type: "object",
    properties: { entries, ttlSeconds, limit },
    required: ["entries", "ttlSeconds"],
    additionalProperties: false,
  },
  output: { type: "object", properties: { claimed }, required: ["claimed"], additionalProperties: false },
};

export const releaseContract = {
  name: "lease/release",
  description:
    "Release leases that lease/claim took, so that their keys can be claimed again at once. Releasing a key " +
    "nobody holds does nothing. Release once the work on the key is done or given up.",
  input: { type: "object", properties: { keys }, required: ["keys"], additionalProperties: false },
  output: { type: "object", additionalProperties: false },
};

/** A key the store refuses fails the call with a sentence its caller can read, which never quotes the key. */
export async function readableLeaseKeys<T>(work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      throw new ToolError("A lease key is not valid text: it holds a NUL or an unpaired surrogate.");
    }
    throw error;
  }
}

export interface LeaseEntry {
  readonly key: string;
  readonly value?: Json;
}

/** What a claim answers for an entry it won. A value of null is one. */
export const claimedValue = (entry: LeaseEntry) => (Object.hasOwn(entry, "value") ? (entry.value as Json) : entry.key);

/** `lease/claim` and `lease/release` over the server's lease store. */
export function leaseTools(store: LeaseStore): HostTool[] {
  return [
    {
      contract: claimContract,
      driver: "host",
      async execute(input) {
        const given = input.entries as unknown as LeaseEntry[];
        const won = await readableLeaseKeys(
          store.claim(
            given.map(item => item.key),
            input.ttlSeconds as number,
            (input.limit as number | undefined) ?? given.length,
          ),
        );
        return { claimed: given.filter((_, index) => won[index]).map(claimedValue) };
      },
    },
    {
      contract: releaseContract,
      driver: "host",
      async execute(input) {
        await readableLeaseKeys(store.release(input.keys as string[]));
        return {};
      },
    },
  ];
}
