import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { AuthOperationOptions, Credential, CredentialStore } from "@earendil-works/pi-ai";

type Entries = Readonly<Record<string, unknown>>;
type Change = (current: Credential | undefined) => Promise<Credential | undefined>;

/** What is there is no credential. It can be a secret all the same, so nothing of it is quoted. */
export class DamagedCredentials extends Error {
  constructor() {
    super("The credential file is damaged");
  }
}

function isCredential(entry: unknown): entry is Credential {
  const value = entry as Partial<Credential> | null | undefined;
  return value?.type === "api_key"
    ? ["string", "undefined"].includes(typeof value.key)
    : value?.type === "oauth" &&
        typeof value.access === "string" &&
        typeof value.refresh === "string" &&
        Number.isFinite(value.expires);
}

function parse(text: string): Entries {
  try {
    // An empty file holds nothing, as it does for Pi.
    const held = JSON.parse(text.replace(/^\uFEFF/, "").trim() || "{}") as Entries | null;
    if (held && !Array.isArray(held) && typeof held === "object") {
      return held;
    }
  } catch {
    // The error quotes the text.
  }
  throw new DamagedCredentials();
}

/**
 * The credentials of Pi's own file, for one process alone. Values are taken literally. Each change is a whole new file
 * in the place of the old one, which stays as it was if that fails. What it has of other providers is carried along,
 * known or not.
 */
export class CredentialFile implements CredentialStore {
  readonly #unfinished: string;
  #lastTurn: Promise<unknown>;

  constructor(private readonly path: string) {
    this.#unfinished = path + ".tmp";
    // A process that was killed can have left a credential there, which no sign-out would find.
    this.#lastTurn = rm(this.#unfinished, { force: true }).catch(() => undefined);
  }

  async read(providerId: string) {
    const held = await this.#load();
    // The ID can be one that somebody chose, such as `constructor`.
    const entry = Object.hasOwn(held, providerId) ? held[providerId] : undefined;
    if (entry === undefined || isCredential(entry)) {
      return entry;
    }
    throw new DamagedCredentials();
  }

  async list() {
    return Object.entries(await this.#load()).flatMap(([providerId, entry]) =>
      isCredential(entry) ? [{ providerId, type: entry.type }] : [],
    );
  }

  /** A new credential replaces what is damaged. A change that depends on the one before finds none there. */
  modify(providerId: string, change: Change, { signal }: AuthOperationOptions = {}) {
    return this.#inTurn(async () => {
      signal?.throwIfAborted();
      const held = await this.#load().catch((error: unknown) => {
        if (!(error instanceof DamagedCredentials)) {
          throw error;
        }
      });
      const entry = held?.[providerId];
      const current = isCredential(entry) ? entry : undefined;
      const next = await change(current);
      if (next) {
        await this.#save({ ...held, [providerId]: next }, signal);
      } else if (!held || entry !== current) {
        throw new DamagedCredentials();
      }
      return next ?? current;
    });
  }

  delete(providerId: string) {
    return this.#inTurn(async () => {
      const { [providerId]: removed, ...rest } = await this.#load();
      if (removed !== undefined) {
        await this.#save(rest);
      }
    });
  }

  #inTurn<T>(work: () => Promise<T>) {
    const turn = this.#lastTurn.then(work);
    this.#lastTurn = turn.catch(() => undefined);
    return turn;
  }

  async #load() {
    try {
      return parse(await readFile(this.path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return {};
      }
      throw error;
    }
  }

  async #save(held: Entries, signal?: AbortSignal) {
    const written = this.#unfinished;
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    try {
      // What a killed process left may have another mode, which writing into it would keep.
      await rm(written, { force: true });
      await writeFile(written, JSON.stringify(held, null, 2), { flag: "wx", mode: 0o600, flush: true });
      signal?.throwIfAborted();
      await rename(written, this.path);
    } catch (error) {
      await rm(written, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
