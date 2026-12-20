import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { type TaskDriver, codes, QuasitError } from "@quasit/core";

import type { InferenceDriverOptions } from "./contract.js";
import { runtimeFor } from "./pi.js";
import type { InferenceDriver } from "./runtime.js";

/**
 * Initialize Pi with an allowlist of provider/model IDs. With authPath, Pi can
 * persist refreshed credentials. Without it, the credential store is in memory.
 *
 * @throws If no model is configured or a requested model is unavailable at startup.
 */
export async function createInferenceDriver({
  models,
  authPath,
  ...options
}: InferenceDriverOptions & { models: readonly string[]; authPath?: string }): Promise<InferenceDriver & TaskDriver> {
  if (!models.length) throw new QuasitError(codes.invalid, "Configure at least one provider/model");
  const pi = await ModelRuntime.create({
    modelsPath: null,
    ...(authPath ? { authPath } : { credentials: new InMemoryCredentialStore() }),
  });
  const runtime = runtimeFor(pi, models, options);
  const available = new Set(pi.getAvailableSnapshot().map(model => model.provider + "/" + model.id));
  const missing = models.find(id => !available.has(id));
  if (missing)
    throw new QuasitError(codes.unavailable, `Model ${missing} is unavailable. Check the provider credentials.`);
  return runtime;
}
