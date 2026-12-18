import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import type {
  Json,
  JsonObject,
  Limits,
  Model,
  Result,
  SessionOptions,
  Update,
} from '@quasit/protocol';
import { codes, QuasitError } from '@quasit/protocol';
import { runtimeFor } from './pi.js';

export interface Turn {
  prompt: string;
  outputSchema?: JsonObject | undefined;
  signal: AbortSignal;
  update: (event: Update) => void;
  call: (name: string, args: JsonObject) => Promise<Json>;
}

export interface Conversation {
  prompt(turn: Turn): Promise<Result>;
  dispose(): void;
}
export interface Runtime {
  models: readonly Model[];
  open(options: SessionOptions, limits: Limits): Promise<Conversation>;
  settle(): Promise<void>;
}

export async function createRuntime({
  models,
  authPath,
}: {
  models: string[];
  authPath?: string;
}): Promise<Runtime> {
  if (!models.length) throw new QuasitError(codes.invalid, 'Configure at least one provider/model');
  const pi = await ModelRuntime.create({
    modelsPath: null,
    ...(authPath ? { authPath } : { credentials: new InMemoryCredentialStore() }),
  });
  const available = new Set(
    pi.getAvailableSnapshot().map((model) => model.provider + '/' + model.id),
  );
  if (models.some((id) => !available.has(id)))
    throw new QuasitError(codes.unavailable, 'Check configured model IDs and provider credentials');
  return runtimeFor(pi, models);
}
