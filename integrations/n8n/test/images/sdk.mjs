// Exercise the SDK shipped inside the extension against the same worker. These
// cases do not stand in for n8n's connected parser and tool adapters.
import { isDeepStrictEqual } from 'node:util';

import { withActions } from './actions.mjs';
import { check, endpoint } from './n8n.mjs';
import { idle, stats, until } from './observe.mjs';

const target = { worker: 'general', model: 'openai/gpt-4.1', timeoutMs: 10000 };
const outputSchema = {
  type: 'object',
  properties: { count: { type: 'integer' } },
  required: ['count'],
  additionalProperties: false,
};

function callback(execute) {
  return {
    ...target,
    prompt: 'callback',
    tools: [
      {
        name: 'fixture',
        description: 'Run a synthetic action',
        inputSchema: { type: 'object' },
        execute,
      },
    ],
  };
}

async function rejects(promise, code) {
  try {
    await promise;
  } catch (error) {
    check(
      error.code === code,
      'Unexpected SDK error code ' + error.code + ' (expected ' + code + ')',
    );
    return;
  }
  throw new Error('Unexpected SDK success');
}

async function structured(client, codes) {
  const before = await stats();
  const result = await client.run({ ...target, prompt: 'correct', outputSchema });
  check(
    result.type === 'structured' && isDeepStrictEqual(result.output, { count: 7 }),
    'Structured correction',
  );
  check(result.usage?.totalTokens === 30 && result.usage.complete, 'Correction usage');
  await rejects(client.run({ ...target, prompt: 'exhaust', outputSchema }), codes.structured);
  check((await stats()).calls === before.calls + 5, 'Unexpected correction attempts');
  await idle();
}

async function callbacks(client, codes) {
  const effects = [];
  const first = Promise.withResolvers();
  const a = client.run(
    callback(() => {
      effects.push('A');
      return first.promise;
    }),
  );
  await until(() => effects.length === 1, 'first callback');
  const b = await client.run(
    callback(() => {
      effects.push('B');
      return 'second';
    }),
  );
  first.resolve('first');
  check(
    b.text === 'second' && (await a).text === 'first' && effects.join() === 'A,B',
    'Callback routing',
  );
  await idle();

  const controller = new globalThis.AbortController();
  const late = Promise.withResolvers();
  let canceled;
  const run = client.run({
    ...callback((_, { signal }) => {
      canceled = signal;
      controller.abort();
      return late.promise;
    }),
    signal: controller.signal,
  });
  await rejects(run, codes.cancelled);
  check(canceled?.aborted, 'Tool received no cancellation');
  late.resolve('ignored');
  await idle();
  await rejects(
    client.run(
      callback(() => {
        effects.push('large');
        return 'x'.repeat(262144);
      }),
    ),
    codes.limit,
  );
  await idle();
  await withActions(async (write) => {
    const { tools } = callback(async () => {
      await write();
      effects.push('write');
      client.close();
      return 'lost';
    });
    const session = await client.createSession({ ...target, tools });
    await rejects(session.prompt({ prompt: 'callback' }), codes.disconnected);
    await idle();
  });
  check(effects.join() === 'A,B,large,write', 'Unexpected or replayed effect');
}

export async function sdkScenarios({ connect, codes }) {
  const client = await connect({ ...endpoint, tls: { ca: endpoint.ca } });
  try {
    await structured(client, codes);
    await callbacks(client, codes);
  } finally {
    client.close();
  }
  globalThis.console.log(
    'Packaged SDK passed: structured correction and exhaustion, callback routing, cancellation, size limit and disconnect after MCP read and Data Table upsert',
  );
}
