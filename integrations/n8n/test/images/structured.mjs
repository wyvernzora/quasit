import { isDeepStrictEqual } from 'node:util';

import { check, metrics, request } from './n8n.mjs';
import { idle, stats, until } from './observe.mjs';
import { withRepairModel } from './repair-model.mjs';
import { execution, failed, send, stopOnMiddleError, success } from './scenarios.mjs';
import { publish } from './workflow.mjs';

// Allow extra fields so the connected parser can strip them. Ajv accepts one
// Unicode code point for maxLength 1. The v1.3 parser counts UTF-16 units.
const schema = JSON.stringify({
  type: 'object',
  properties: {
    output: { type: 'string', maxLength: 1 },
    rows: { type: 'array', items: { type: 'array', items: { type: ['integer', 'null'] } } },
  },
  required: ['output'],
});

function parser(credential, model, { timeoutSeconds = 15, settings = {}, proceed = true } = {}) {
  const node = {
    name: 'Parser',
    type: '@n8n/n8n-nodes-langchain.outputParserStructured',
    typeVersion: 1.3,
    parameters: { schemaType: 'manual', inputSchema: schema, autoFix: Boolean(model), ...settings },
  };
  const inputs = [{ node, target: 'Quasit', connection: 'ai_outputParser' }];
  if (model) inputs.push({ node: model, target: 'Parser', connection: 'ai_languageModel' });
  return publish(credential, {
    batch: true,
    proceed,
    timeoutSeconds,
    parameters: { outputMode: 'parser' },
    inputs,
  });
}

async function counted(sessions, calls, run) {
  const before = await stats();
  const opened = (await metrics())('sessions_opened_total');
  await run();
  await idle();
  check((await stats()).calls === before.calls + calls, 'Unexpected worker attempts');
  check(
    (await metrics())('sessions_opened_total') === opened + sessions,
    'Unexpected worker session replay',
  );
}

function error(index, message) {
  return { key: 'item-' + index, error: message, counts: [null, null, null, null] };
}

async function manual(credential, parse) {
  const explicit = await publish(credential, {
    batch: true,
    proceed: true,
    parameters: { outputMode: 'schema', outputSchema: schema },
  });
  await counted(4, 7, async () => {
    const items = await send(
      explicit,
      'structured-plain',
      'structured-exhaust',
      'structured-correct',
      'structured-nested',
    );
    check(
      isDeepStrictEqual(items, [
        success(0, { output: 'A', usage: 'domain' }),
        error(1, 'Quasit exhausted structured corrections without a valid submission.'),
        success(2, { output: 'C' }, 20, 2),
        success(3, { output: 'N', rows: [[1, null], [2]] }),
      ]),
      'Explicit schema correction, exhaustion or pairing',
    );
  });
  const stop = await parser(credential, undefined, { proceed: false });
  await counted(2, 3, () =>
    stopOnMiddleError(
      stop,
      parse,
      ['structured-transform', 'structured-repair', 'structured-plain'],
      'The Structured Output Parser rejected the submission.',
    ),
  );
  const connected = await parser(credential);
  await counted(3, 4, async () => {
    const items = await send(
      connected,
      'structured-repair',
      'structured-transform',
      'structured-nested',
    );
    check(
      isDeepStrictEqual(items, [
        error(0, 'The Structured Output Parser rejected the submission.'),
        success(1, { output: 'B' }),
        success(2, { output: 'N', rows: [[1, null], [2]] }),
      ]),
      'Parser rejection or nested output transformation',
    );
  });
}

async function interrupt(credential, node, model) {
  model.mode = 'hold';
  const before = model.calls;
  const cancel = await parser(credential, node);
  await counted(1, 2, async () => {
    const result = failed(send(cancel, 'structured-repair', 'structured-transform'));
    await until(() => model.pending === 1, 'repair request');
    const { id } = await execution(cancel, 'running');
    await request('/rest/executions/' + id + '/stop', {});
    check(await result, 'Canceled repair returned success');
    await execution(cancel, 'canceled');
    await until(() => model.pending === 0, 'canceled repair connection');
  });
  check(model.calls === before + 1, 'Cancellation must interrupt exactly one repair');
  const deadline = await parser(credential, node, { timeoutSeconds: 1 });
  await counted(1, 2, async () => {
    const timed = await send(deadline, 'structured-repair');
    check(
      isDeepStrictEqual(timed, [error(0, 'Quasit output parsing timed out.')]),
      'Parser deadline',
    );
    await until(() => model.pending === 0, 'timed-out repair connection');
  });
  check(model.calls === before + 2, 'Deadline must interrupt exactly one repair');
}

export async function structured(credential, parse) {
  await manual(credential, parse);
  await withRepairModel(async (model, node) => {
    const bad = await parser(credential, node, {
      settings: { customizeRetryPrompt: true, prompt: '{error} {unknown}' },
    });
    await counted(0, 0, async () => {
      const items = await send(bad, 'structured-repair');
      check(
        model.calls === 0 &&
          isDeepStrictEqual(items, [
            error(
              0,
              'Auto-Fix Format requires {error} and supports only {completion}, {instructions} and {error}.',
            ),
          ]),
        'Incompatible repair preflight',
      );
    });
    const connected = await parser(credential, node);
    await counted(3, 6, async () => {
      const items = await send(
        connected,
        'structured-repair',
        'structured-text',
        'structured-transform',
      );
      const repairUsage = { inputTokens: 13, outputTokens: 4, totalTokens: 17, complete: true };
      check(
        model.calls === 1 &&
          isDeepStrictEqual(items, [
            { ...success(0, { output: 'R' }, 20, 2), repairUsage },
            error(1, 'Quasit exhausted structured corrections without a valid submission.'),
            success(2, { output: 'B' }),
          ]),
        'Parser repair, transformation or usage separation',
      );
    });
    model.mode = 'invalid';
    await counted(1, 2, async () => {
      const items = await send(connected, 'structured-repair');
      check(
        model.calls === 2 &&
          isDeepStrictEqual(items, [
            error(0, 'The Structured Output Parser could not repair the submission.'),
          ]),
        'Failed repair or leaked diagnostics',
      );
    });
    model.mode = 'unreported';
    await counted(1, 2, async () => {
      const items = await send(connected, 'structured-repair');
      check(
        model.calls === 3 &&
          isDeepStrictEqual(items, [
            { ...success(0, { output: 'R' }, 20, 2), repairUsage: { complete: false } },
          ]),
        'Missing repair usage',
      );
    });
    await interrupt(credential, node, model);
  });
  globalThis.console.log(
    'Structured workflows passed: explicit and connected schemas, correction, transformation, repair, cancellation and deadline',
  );
}
