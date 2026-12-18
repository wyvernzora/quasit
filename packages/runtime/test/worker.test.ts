import { connect as tcpConnect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  fauxProvider,
  fauxAssistantMessage as message,
  fauxToolCall as call,
  fauxText,
  getCurrentTools,
  InMemoryCredentialStore,
} from '@earendil-works/pi-ai';
import { connect, type Tool, type Update } from '@quasit/client';
import { codes, Peer, VERSION, SUBMIT } from '@quasit/protocol';
import { listen, type WorkerOptions } from '@quasit/worker';
import { runtimeFor } from '../src/pi.js';

const token = 'fixture-token';
const config = { worker: 'general', model: 'faux/faux-1' };
const outputSchema = {
  type: 'object',
  properties: { count: { type: 'integer' } },
  required: ['count'],
  additionalProperties: false,
};
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function setup(overrides: Partial<WorkerOptions> = {}, contextWindow = 128000) {
  const pi = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const provider = fauxProvider({ models: [{ id: 'faux-1', contextWindow }] });
  pi.registerNativeProvider(provider.provider);
  const runtime = runtimeFor(pi, [config.model]);
  const server = await listen({ token, runtime, ...overrides });
  cleanup.push(() => server.close());
  const client = await connect({ port: server.port, token });
  return { server, client, provider };
}
function tool(execute: Tool['execute']): Tool {
  return { name: 'lookup', description: 'Find item', inputSchema: { type: 'object' }, execute };
}

test('authenticates before discovery, rejects incompatible versions and isolates sessions by socket', async () => {
  const { server, client } = await setup();
  const port = server.port;
  await expect(connect({ port, token: 'wrong' })).rejects.toMatchObject({
    code: codes.unauthorized,
  });
  const peer = new Peer(tcpConnect(port, '127.0.0.1'), {});
  await expect(peer.call('workers/list', {})).rejects.toMatchObject({ code: codes.unauthorized });
  await expect(peer.call('initialize', { version: 0, token })).rejects.toMatchObject({
    code: codes.version,
  });
  await peer.call('initialize', { version: VERSION, token });
  expect(await client.listWorkers()).toEqual([await client.describeWorker('general')]);
  expect(await client.listModels('general')).toEqual([
    { id: config.model, reasoningEfforts: ['off'] },
  ]);
  expect(server.stats().opened).toBe(0);
  await expect(client.createSession({ ...config, reasoningEffort: 'high' })).rejects.toMatchObject({
    code: codes.unavailable,
  });
  const session = await client.createSession(config);
  await expect(
    peer.call('session/prompt', { sessionId: session.id, turnId: 'test', prompt: 'foreign' }),
  ).rejects.toMatchObject({ code: codes.closed });
  await peer.call('session/close', { sessionId: session.id });
  expect(server.stats().active).toBe(1);
  await session.close();
  await session.close();
  expect(server.stats().active).toBe(0);
});

test('complete tool batches and raw validation precede effects, only the first valid submission terminates', async () => {
  const { client, provider, server } = await setup({ limits: { maxCorrections: 6 } });
  const execute = vi.fn(() => 0);
  const updates: Update[] = [];
  const valid = call(SUBMIT, { count: 1 });
  const feedback: string[] = [];
  provider.setResponses([
    message([call('lookup', {}), valid]),
    message([valid, call(SUBMIT, { count: 2 })]),
    message(call(SUBMIT, { count: '1' })),
    (ctx) => {
      feedback.push(JSON.stringify(ctx.messages.at(-1)));
      return message(call(SUBMIT, { count: 1, extra: true }));
    },
    message({ ...call(SUBMIT, {}), argumentsError: 'broken JSON' }),
    message('{"count":1}'),
    (ctx) => {
      feedback.push(JSON.stringify(getCurrentTools(ctx.messages)));
      return message([fauxText('Working...'), call(SUBMIT, { count: 42 }), fauxText('Done')]);
    },
    message('unexpected continuation'),
  ]);
  const result = await client.run({
    ...config,
    prompt: 'count',
    tools: [tool(execute)],
    outputSchema,
    onUpdate: (event) => updates.push(event),
  });
  expect(result).toEqual({ type: 'structured', output: { count: 42 } });
  expect(provider.state.callCount).toBe(7);
  expect(execute).not.toHaveBeenCalled();
  expect(feedback[0]).toContain('/count');
  expect(feedback[1]).toContain(SUBMIT);
  expect(updates.some((u) => u.type === 'text')).toBe(true);
  expect(server.stats()).toMatchObject({
    active: 0,
    closed: 1,
    retries: { batch: 2, validation: 3, missing: 1 },
  });
});

test('explicit sessions retain context but remove the submission tool on the next plain prompt', async () => {
  const { client, provider } = await setup();
  const session = await client.createSession({ ...config, instructions: 'Summarize orders.' });
  const requests: string[] = [];
  provider.setResponses([
    message(call(SUBMIT, { count: 3 })),
    (ctx) => {
      requests.push(
        JSON.stringify(ctx.messages[0]),
        JSON.stringify(getCurrentTools(ctx.messages)),
        JSON.stringify(ctx.messages),
      );
      return message('final');
    },
  ]);
  await session.prompt({ prompt: 'first question', outputSchema });
  expect(await session.prompt({ prompt: 'second question' })).toEqual({
    type: 'text',
    text: 'final',
  });
  expect(requests[0]).toContain('Summarize orders.');
  expect(requests[0]).not.toContain('coding');
  expect(requests[1]).toBe('[]');
  expect(requests[2]).toContain('first question');
  await session.close();
});

test('rejects invalid schemas and duplicate or reserved tools before inference and bounds retries', async () => {
  const { client, server, provider } = await setup();
  const lookup = tool(() => null);
  for (const tools of [[lookup, lookup], [{ ...lookup, name: SUBMIT }]]) {
    await expect(client.createSession({ ...config, tools })).rejects.toMatchObject({
      code: codes.invalid,
    });
  }
  for (const schema of [
    { type: 'array' },
    { type: 'object', $ref: 'https://example.invalid' },
    { type: 'object', properties: { a: { pattern: 'x' } } },
  ]) {
    await expect(
      client.run({ ...config, prompt: 'test', outputSchema: schema }),
    ).rejects.toMatchObject({ code: codes.invalid });
  }
  expect(provider.state.callCount).toBe(0);
  provider.setResponses([message('missing'), message('missing'), message('unexpected')]);
  await expect(
    client.run({ ...config, prompt: 'test', outputSchema, maxCorrections: 1 }),
  ).rejects.toMatchObject({ code: codes.structured });
  expect(provider.state.callCount).toBe(2);
  expect(server.stats().active).toBe(0);
});

test('overlapping callbacks stay with B after A closes and C opens', async () => {
  const { client, provider } = await setup();
  const entered = Promise.withResolvers<boolean>();
  const release = Promise.withResolvers<string>();
  const replies: string[] = [];
  const next = () => message(call('lookup', {}));
  const answer = () => message('ok');
  const a = await client.createSession({ ...config, tools: [tool(() => 'A')] });
  const b = await client.createSession({
    ...config,
    tools: [
      tool(() => {
        entered.resolve(true);
        return release.promise;
      }),
    ],
  });
  provider.setResponses([
    next(),
    next(),
    (ctx) => {
      replies.push(JSON.stringify(ctx.messages.at(-1)));
      return answer();
    },
    next(),
    (ctx) => {
      replies.push(JSON.stringify(ctx.messages.at(-1)));
      return answer();
    },
    (ctx) => {
      replies.push(JSON.stringify(ctx.messages.at(-1)));
      return answer();
    },
  ]);
  const pending = b.prompt({ prompt: 'B' });
  await entered.promise;
  await expect(b.prompt({ prompt: 'overlap' })).rejects.toMatchObject({ code: codes.busy });
  await a.prompt({ prompt: 'A' });
  await a.close();
  await client.run({ ...config, tools: [tool(() => 'C')], prompt: 'C' });
  release.resolve('B');
  await pending;
  await b.close();
  expect(replies).toHaveLength(3);
  for (const [index, id] of ['A', 'C', 'B'].entries())
    expect(replies[index]).toContain(JSON.stringify(JSON.stringify(id)));
});

test.each(['cancel', 'timeout', 'disconnect'])(
  'aborts callback on %s and releases capacity without replay',
  async (action) => {
    const { client, provider, server } = await setup({ maxSessions: 1 });
    const entered = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<string>();
    const execute = vi.fn<Tool['execute']>((_, { signal }) => {
      entered.resolve(signal);
      return release.promise;
    });
    provider.setResponses([message(call('lookup', {})), message('must not run')]);
    const controller = new AbortController();
    const pending = client.run({
      ...config,
      tools: [tool(execute)],
      prompt: 'go',
      timeoutMs: action === 'timeout' ? 200 : 3000,
      signal: controller.signal,
    });
    const signal = await entered.promise;
    await expect(client.createSession(config)).rejects.toMatchObject({ code: codes.busy });
    if (action === 'cancel') controller.abort();
    if (action === 'disconnect') client.close();
    const code =
      action === 'cancel'
        ? codes.cancelled
        : action === 'timeout'
          ? codes.timeout
          : codes.disconnected;
    await expect(pending).rejects.toMatchObject({ code });
    expect(signal.aborted).toBe(true);
    release.resolve('late');
    await vi.waitFor(() => {
      expect(server.stats().active).toBe(0);
    });
    await delay(10);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(provider.state.callCount).toBe(1);
  },
);

test('an idle session expires and capacity is reused', async () => {
  const { client, server } = await setup({ idleMs: 30, maxSessions: 1 });
  const session = await client.createSession(config);
  await vi.waitFor(() => {
    expect(server.stats().expired).toBe(1);
  });
  await expect(session.prompt({ prompt: 'expired' })).rejects.toMatchObject({ code: codes.closed });
  await (await client.createSession(config)).close();
});

test('compaction waits until the next prompt and restores only the current task loadout', async () => {
  const { client, server, provider } = await setup({}, 48000);
  const session = await client.createSession({ ...config, instructions: 'Summarize orders.' });
  const observed: string[] = [];
  const submit = () => message(call(SUBMIT, { count: 5 }));
  provider.setResponses([
    submit(),
    submit(),
    (ctx) => {
      observed.push(JSON.stringify(getCurrentTools(ctx.messages)));
      return message('Order summary marker');
    },
    (ctx) => {
      observed.push(JSON.stringify(ctx.messages[0]), JSON.stringify(ctx.messages));
      return message('finished');
    },
  ]);
  await session.prompt({ prompt: 'first order', outputSchema });
  await session.prompt({ prompt: 'data'.repeat(47000), outputSchema });
  expect(provider.state.callCount).toBe(2);
  expect(await session.prompt({ prompt: 'summarize' })).toEqual({ type: 'text', text: 'finished' });
  expect(observed[0]).toBe('[]');
  expect(observed[1]).toContain('Summarize orders.');
  expect(observed[1]).not.toMatch(/coding|submit_response|AGENTS.md/);
  expect(observed[2]).toContain('Order summary marker');
  expect(server.stats().retries.compaction).toBeGreaterThan(0);
  await session.close();
});

test('enforces model, tool and output ceilings before another request or effect', async () => {
  const { client, provider, server } = await setup({
    limits: { maxTurns: 1, maxToolCalls: 1, maxOutputBytes: 512 },
  });
  const execute = vi.fn(() => 0);
  provider.setResponses([
    message([call('lookup', {}), call('lookup', {})]),
    message('a'.repeat(800)),
    message(call('lookup', {})),
    message('unexpected'),
  ]);
  const run = () =>
    client.run({
      ...config,
      prompt: 'go',
      tools: [tool(execute)],
      maxTurns: 100,
      maxToolCalls: 50,
    });
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  expect(execute).not.toHaveBeenCalled();
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  await expect(run()).rejects.toMatchObject({ code: codes.limit });
  expect(provider.state.callCount).toBe(3);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(server.stats().active).toBe(0);
});

test('disconnect propagates to active inference, even before the first model token', async () => {
  const { client, server, provider } = await setup();
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<string>();
  provider.setResponses([
    async (_, options) => {
      if (options?.signal) entered.resolve(options.signal);
      return message(await release.promise);
    },
  ]);
  const pending = client.run({ ...config, prompt: 'begin' });
  const signal = await entered.promise;
  client.close();
  await expect(pending).rejects.toMatchObject({ code: codes.disconnected });
  await vi.waitFor(() => {
    expect(signal.aborted).toBe(true);
  });
  release.resolve('late');
  expect(server.stats().active).toBe(0);
});

test('malformed arguments cannot turn into a valid empty object', async () => {
  const { client, provider } = await setup();
  provider.setResponses([
    message({ ...call(SUBMIT, {}), argumentsError: 'malformed' }),
    message(call(SUBMIT, { corrected: true })),
  ]);
  const result = await client.run({ ...config, prompt: 'go', outputSchema: { type: 'object' } });
  expect(result).toEqual({ type: 'structured', output: { corrected: true } });
  expect(provider.state.callCount).toBe(2);
});

test('invalid client arguments cannot cause effects, and a failed callback stops sibling actions', async () => {
  const { client, provider, server } = await setup();
  const execute = vi.fn<Tool['execute']>(() => {
    throw new Error('sensitive client detail');
  });
  provider.setResponses([
    message(call('lookup', { count: '1' })),
    message([call('lookup', { count: 1 }), call('lookup', { count: 2 })]),
    message('unexpected retry'),
  ]);
  await expect(
    client.run({
      ...config,
      prompt: 'go',
      tools: [{ ...tool(execute), inputSchema: outputSchema }],
    }),
  ).rejects.toMatchObject({
    code: codes.tool,
    message: 'Tool failed. Its outcome may be unknown.',
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]?.[0]).toEqual({ count: 1 });
  expect(provider.state.callCount).toBe(2);
  expect(server.stats().active).toBe(0);
});

test('the prompt deadline interrupts Pi retry backoff', async () => {
  const { client, provider, server } = await setup();
  provider.setResponses([
    message('', { stopReason: 'error', errorMessage: '503 Service Unavailable' }),
    message('late'),
  ]);
  await expect(client.run({ ...config, prompt: 'go', timeoutMs: 250 })).rejects.toMatchObject({
    code: codes.timeout,
  });
  expect(server.stats()).toMatchObject({ active: 0, retries: { provider: 1 } });
  expect(provider.state.callCount).toBe(1);
});

test('a throwing progress listener cannot disconnect another session', async () => {
  const { client, provider } = await setup();
  const other = await client.createSession(config);
  provider.setResponses([message('first'), message('second')]);
  await expect(
    client.run({
      ...config,
      prompt: 'first',
      onUpdate: () => {
        throw new Error('private listener detail');
      },
    }),
  ).rejects.toMatchObject({ code: codes.internal });
  await expect(other.prompt({ prompt: 'second' })).resolves.toEqual({
    type: 'text',
    text: 'second',
  });
  await other.close();
});
