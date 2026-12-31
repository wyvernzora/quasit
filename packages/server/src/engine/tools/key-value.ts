import { codes, type HostTool, type Json, type KeyValueStore, QuasitError, ToolError } from "@quasit/core";

import { deleteContract, getContract, listContract, setContract } from "./key-value-contracts.js";

/** The largest value `kv/set` keeps, in UTF-8 bytes of its JSON text. A schema cannot say this. */
const maxValueBytes = 262144;

/** The number of entries `kv/list` returns when the call gives no `limit`. */
const defaultLimit = 100;

/** Text the store refuses fails the call with a sentence its caller can read, which never quotes the text. */
export async function readableEntryText<T>(work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      throw new ToolError("A key, prefix or after is not valid text: it holds a NUL or an unpaired surrogate.");
    }
    throw error;
  }
}

export function refuseLargeValue(value: Json) {
  if (Buffer.byteLength(JSON.stringify(value)) > maxValueBytes) {
    throw new ToolError("The value is too large: its JSON text may hold at most 262,144 bytes in UTF-8.");
  }
}

/** `kv/get`, `kv/set`, `kv/delete` and `kv/list` over the server's key-value store. */
export function keyValueTools(store: KeyValueStore): HostTool[] {
  return [getTool(store), setTool(store), deleteTool(store), listTool(store)];
}

function getTool(store: KeyValueStore): HostTool {
  return {
    contract: getContract,
    driver: "host",
    readOnly: true,
    async execute(input) {
      const found = await readableEntryText(store.get(input.namespace as string, input.key as string));
      return found ? { found: true, value: found.value } : { found: false };
    },
  };
}

function setTool(store: KeyValueStore): HostTool {
  return {
    contract: setContract,
    driver: "host",
    async execute(input) {
      const value = input.value as Json;
      refuseLargeValue(value);
      const ttlSeconds = input.ttlSeconds as number | undefined;
      await readableEntryText(store.set(input.namespace as string, input.key as string, value, ttlSeconds));
      return {};
    },
  };
}

function deleteTool(store: KeyValueStore): HostTool {
  return {
    contract: deleteContract,
    driver: "host",
    async execute(input) {
      await readableEntryText(store.delete(input.namespace as string, input.key as string));
      return {};
    },
  };
}

function listTool(store: KeyValueStore): HostTool {
  return {
    contract: listContract,
    driver: "host",
    readOnly: true,
    async execute(input) {
      const limit = (input.limit as number | undefined) ?? defaultLimit;
      const { prefix, after } = input as { prefix?: string; after?: string };
      // One more than asked shows whether another page follows.
      const options = {
        limit: limit + 1,
        ...(prefix !== undefined && { prefix }),
        ...(after !== undefined && { after }),
      };
      const found = await readableEntryText(store.list(input.namespace as string, options));
      const entries = found.slice(0, limit).map(({ key, value }) => ({ key, value }));
      const last = entries.at(-1);
      return { entries, ...(found.length > limit && last && { next: last.key }) };
    },
  };
}
