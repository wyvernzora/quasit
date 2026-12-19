import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/protocol";

import { runtimeFor } from "./pi.js";
import type { Runtime } from "./runtime.js";

/**
 * Initialize Pi with an allowlist of provider/model IDs. With authPath, Pi can
 * persist refreshed credentials. Without it, the credential store is in memory.
 *
 * @throws If no model is configured or a requested model is unavailable at startup.
 */
export async function createRuntime({ models, authPath }: { models: string[]; authPath?: string }): Promise<Runtime> {
  if (!models.length) throw new QuasitError(codes.invalid, "Configure at least one provider/model");
  const pi = await ModelRuntime.create({
    modelsPath: null,
    ...(authPath ? { authPath } : { credentials: new InMemoryCredentialStore() }),
  });
  const available = new Set(pi.getAvailableSnapshot().map(model => model.provider + "/" + model.id));
  if (models.some(id => !available.has(id)))
    throw new QuasitError(codes.unavailable, "Check configured model IDs and provider credentials");
  return runtimeFor(pi, models);
}
