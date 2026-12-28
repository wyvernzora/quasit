// Manual only. This sends one real job and may rotate the supplied OAuth credentials.
import console from 'node:console';

import process from 'node:process';

import { createInferenceDriver } from '@quasit/driver-inference';

const { QUASIT_AUTH_PATH: authPath } = process.env;
const [, , model, reasoningEffort] = process.argv;
if (!authPath || !model?.startsWith('openai-codex/') || !reasoningEffort) {
  throw new Error('Set QUASIT_AUTH_PATH and pass an openai-codex/model ID and reasoning level.');
}

const runtime = await createInferenceDriver({ models: [model], authPath });
try {
  const [entry] = runtime.models;
  if (!entry.reasoningEfforts.includes(reasoningEffort)) {
    throw new Error('Choose a reasoning level from ' + entry.reasoningEfforts.join(', '));
  }
  const result = await runtime.run({
    model,
    reasoningEffort,
    timeoutMs: 60000,
    prompt: 'Reply with just the word OK.',
  });
  if (result.type !== 'text' || result.text.trim().toLowerCase() !== 'ok') {
    throw new Error('Unexpected model response');
  }
  console.info('Codex smoke test passed', model, reasoningEffort);
} finally {
  await runtime.close();
}
