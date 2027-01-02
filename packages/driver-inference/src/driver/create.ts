import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

import { CredentialFile } from "../credentials/file.js";
import { runtimeFor } from "../pi/backend.js";
import { type ModelProvider, providersOf } from "../sign-in/providers.js";

import type { InferenceDriverOptions } from "./contract.js";
import type { InferenceDriver, SessionRuntime } from "./runtime.js";

type Options = InferenceDriverOptions & { models?: readonly string[]; authPath?: string };

interface SigningIn {
  /** Those that one can sign in to. The driver finds a credential as soon as it is stored. */
  readonly providers: readonly ModelProvider[];
}

/** The same driver with the session API that only this package's tests use. */
export async function openInferenceDriver(given: Options): Promise<SessionRuntime & SigningIn> {
  const { models, authPath, ...options } = given;
  if (models?.length === 0) {
    throw new QuasitError(codes.invalid, "Configure at least one provider/model");
  }
  const stored = authPath ? new CredentialFile(authPath) : undefined;
  const pi = await ModelRuntime.create({
    modelsPath: null,
    credentials: stored ?? new InMemoryCredentialStore(),
  });
  const providers = providersOf(pi, stored);
  const sessions = runtimeFor(pi, models, options);
  const closeSessions = sessions.close;
  // A spread would copy the models of this moment.
  const runtime = Object.assign(sessions, {
    providers,
    close: async () => {
      await Promise.all([...providers.map(({ signIn }) => signIn?.close()), closeSessions()]);
    },
  });
  if (!models) {
    return runtime;
  }
  const available = new Set(pi.getAvailableSnapshot().map(model => model.provider + "/" + model.id));
  const missing = models.find(id => !available.has(id));
  if (missing) {
    throw new QuasitError(codes.unavailable, `Model ${missing} is unavailable. Check the provider credentials.`);
  }
  return runtime;
}

/**
 * Initialize Pi with an optional allowlist of provider/model IDs. With authPath, the
 * credentials are kept in that file, which only this process may write. Without it, they are kept in memory.
 * Without `models`, a task may name any model Pi knows, and nothing is checked at startup:
 * an unknown model or missing credentials fail only the run that uses the model.
 *
 * @throws If `models` is empty or names a model that is unavailable at startup.
 */
export const createInferenceDriver: (options: Options) => Promise<InferenceDriver & SigningIn> = openInferenceDriver;
