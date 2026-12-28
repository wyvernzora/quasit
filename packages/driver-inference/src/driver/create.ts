import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

import { runtimeFor } from "../pi/backend.js";

import type { InferenceDriverOptions } from "./contract.js";
import type { InferenceDriver, SessionRuntime } from "./runtime.js";

type Options = InferenceDriverOptions & { models?: readonly string[]; authPath?: string };

/** The same driver with the session API that only this package's tests use. */
export async function openInferenceDriver({ models, authPath, ...options }: Options): Promise<SessionRuntime> {
  if (models?.length === 0) {
    throw new QuasitError(codes.invalid, "Configure at least one provider/model");
  }
  const pi = await ModelRuntime.create({
    modelsPath: null,
    ...(authPath ? { authPath } : { credentials: new InMemoryCredentialStore() }),
  });
  const runtime = runtimeFor(pi, models, options);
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
 * Initialize Pi with an optional allowlist of provider/model IDs. With authPath, Pi can
 * persist refreshed credentials. Without it, the credential store is in memory.
 * Without `models`, a task may name any model Pi knows, and nothing is checked at startup:
 * an unknown model or missing credentials fail only the run that uses the model.
 *
 * @throws If `models` is empty or names a model that is unavailable at startup.
 */
export const createInferenceDriver: (options: Options) => Promise<InferenceDriver> = openInferenceDriver;
