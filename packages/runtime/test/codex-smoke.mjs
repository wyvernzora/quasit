// Manual only. This sends one real job and may rotate the supplied OAuth credentials.
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';

import { connect } from '@quasit/client';
import { createRuntime } from '@quasit/runtime';
import { listen } from '@quasit/worker';

const { QUASIT_AUTH_PATH: authPath } = process.env;
const [, , model, reasoningEffort] = process.argv;
if (!authPath || !model?.startsWith('openai-codex/') || !reasoningEffort)
  throw new Error('Set QUASIT_AUTH_PATH and pass an openai-codex/model ID and reasoning level.');

const runtime = await createRuntime({ models: [model], authPath });
const token = randomUUID();
const server = await listen({ runtime, token });
try {
  const client = await connect({ port: server.port, token });
  try {
    const worker = 'general';
    const [entry] = await client.listModels(worker);
    if (!entry.reasoningEfforts.includes(reasoningEffort))
      throw new Error('Choose a reasoning level from ' + entry.reasoningEfforts.join(', '));
    const result = await client.run({
      worker,
      model,
      reasoningEffort,
      timeoutMs: 60000,
      prompt: 'Reply with just the word OK.',
    });
    if (result.type !== 'text' || result.text.trim().toLowerCase() !== 'ok')
      throw new Error('Unexpected model response');
    console.info('Codex smoke test passed', model, reasoningEffort);
  } finally {
    client.close();
  }
} finally {
  await server.close();
}
