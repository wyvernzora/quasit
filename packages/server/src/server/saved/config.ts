import { codes, QuasitError, type TaskDriver } from "@quasit/core";
import type { InferenceDriver, InferenceDriverOptions, ModelProvider } from "@quasit/driver-inference";

import { KeyRing } from "../../durable/key-ring.js";
import { unbounded } from "../../engine/inference-options.js";
import { requireReceiptKey } from "../../saved/commands/accept.js";
import { sealedSecretStore, secretSealer } from "../../sealing/secret-store.js";
import type { Queryable } from "../../store/queryable.js";
import { postgresSecretStore } from "../../store/secrets/store.js";
import type { LogEntry } from "../log-sink.js";
import { logSink } from "../log-sink.js";
import { stage } from "../stages.js";

/** What whoever opens the server has to know before it is open. */
export interface OpeningEvents {
  /** The lock is lost, also while the server is still being opened. */
  readonly onLost?: (() => void) | undefined;
  /** The server cannot be opened for this, and what is open of it is closed next. */
  readonly onFailure?: ((failure: unknown) => void) | undefined;
}

type OpenedInference = TaskDriver &
  Partial<Pick<InferenceDriver, "setMaxSessions" | "setProviders"> & { readonly providers: readonly ModelProvider[] }>;

/** What a server of saved tasks is opened with. The URL and the keys are secrets, which nothing here quotes. */
export interface SavedServerConfig extends OpeningEvents {
  /** The one database, with everything that the server stores. */
  readonly url: string;
  /** At least 32 bytes, the same ones for as long as the installation lives. */
  readonly receiptKey: Uint8Array | undefined;
  /** What seals the values of secrets, 32 bytes. */
  readonly secretKey: Uint8Array;
  /** What seals what runs are given, do and answer: 32 bytes each, and the name of the one that seals from now on. */
  readonly runKeys: { readonly current: string; readonly keys: Readonly<Record<string, Uint8Array>> };
  /** One that throws or rejects stops nothing. */
  readonly log: ((entry: LogEntry) => unknown) | undefined;
  /** How long a close waits for the runs that go on, up to 24 days. */
  readonly graceMs: number;
  /** Execute no run, for an operator to look at them first. */
  readonly hold?: boolean;
  /** Opens the one inference driver. This server closes it. One can sign in to its `providers`, if it has any. */
  readonly inference: (options: InferenceDriverOptions) => Promise<OpenedInference>;
}

/** All that has to be right before anything is opened, in the form in which it is used. */
export async function checkedConfig({ receiptKey, secretKey, runKeys, log, graceMs }: SavedServerConfig) {
  const ownSecretKey = Uint8Array.from(secretKey);
  const keys = {
    receiptKey: requireReceiptKey(receiptKey),
    sealSecret: await stage("The key of the secrets is not one", () => secretSealer(ownSecretKey)),
    secretsOf: (session: Queryable) => sealedSecretStore(postgresSecretStore(session), ownSecretKey),
    keys: await stage("The keys of the runs are not right", () => new KeyRing(runKeys.current, runKeys.keys)),
  };
  if (!log) {
    throw new QuasitError(codes.invalid, "The server needs a log");
  }
  if (!(graceMs >= 0 && graceMs <= unbounded)) {
    throw new QuasitError(codes.invalid, `The grace of a shutdown is not 0 to ${String(unbounded)} ms`);
  }
  return { ...keys, log: logSink(log), graceMs };
}

export type CheckedConfig = Awaited<ReturnType<typeof checkedConfig>>;
