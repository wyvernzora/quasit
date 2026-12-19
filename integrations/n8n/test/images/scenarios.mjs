import { isDeepStrictEqual } from 'node:util';
import { check, request, metrics } from './n8n.mjs';
import { publish } from './workflow.mjs';
import { idle, stats, until } from './observe.mjs';

const failure = 'Quasit model provider failed.';
export function send({ webhook }, ...prompts) {
  return request(webhook, {
    items: prompts.map((chatInput, i) => ({ key: 'item-' + i, chatInput })),
  });
}

export function success(index, output, n = 10, attempts = 1) {
  return {
    key: 'item-' + index,
    output,
    counts: [n, n / 2, n * 1.5, true],
    usage: {
      input: n - 2 * attempts,
      cacheRead: 2 * attempts,
      cacheWrite: 0,
      output: n / 2,
      reasoning: 0,
      inputTokens: n,
      outputTokens: n / 2,
      totalTokens: n * 1.5,
      complete: true,
    },
  };
}

export async function execution(workflow, status) {
  const filter = encodeURIComponent(JSON.stringify({ workflowId: workflow.id }));
  return until(async () => {
    const { data } = await request('/rest/executions?filter=' + filter);
    return data.results.find((run) => run.workflowId === workflow.id && run.status === status);
  }, 'execution ' + status);
}

export async function failed(promise) {
  try {
    await promise;
  } catch (error) {
    return error.message.endsWith(' HTTP 500');
  }
  return false;
}

export async function stopOnMiddleError(workflow, parse, prompts, message) {
  check(await failed(send(workflow, ...prompts)), 'Expected workflow failure');
  const { id } = await execution(workflow, 'error');
  const { data } = await request('/rest/executions/' + id);
  const { error, runData } = parse(data.data).resultData;
  check(
    error.context.itemIndex === 1 && error.message === message && !runData.Downstream,
    'Stop mode error or index',
  );
}

async function errors(credential, parse) {
  const workflow = await publish(credential, { batch: true, chat: true });
  const before = await stats();
  await stopOnMiddleError(workflow, parse, ['first', 'fail', 'second'], failure);
  check((await stats()).calls === before.calls + 2, 'Stop mode dispatched another item');
  await idle();
}

async function parallel(workflow) {
  const both = Promise.all([send(workflow, 'hold-A'), send(workflow, 'hold-B')]);
  await until(async () => (await stats()).waiting === 2, 'two simultaneous requests');
  check((await metrics())('active_sessions') === 2, 'Expected concurrent sessions');
  await stats(true);
  const [a, b] = await both;
  check(
    isDeepStrictEqual(a, [success(0, 'hold-A')]) && isDeepStrictEqual(b, [success(0, 'hold-B')]),
    'Concurrent workflow routing',
  );
  await idle();
}

async function cancel(credential) {
  const workflow = await publish(credential, { batch: true, proceed: true, chat: true });
  const before = await stats();
  const canceled = failed(send(workflow, 'hold-cancel', 'second'));
  await until(async () => (await stats()).waiting === 1, 'active inference');
  const { id } = await execution(workflow, 'running');
  await request('/rest/executions/' + id + '/stop', {});
  check(await canceled, 'Canceled webhook returned success');
  await execution(workflow, 'canceled');
  await idle();
  const after = await stats();
  check(
    after.aborted === before.aborted + 1 && after.calls === before.calls + 1,
    'Cancellation did not abort and stop batch',
  );
}

export async function workflows(credential, parse) {
  const workflow = await publish(credential, { batch: true, proceed: true });
  const batch = await send(workflow, 'first', 'fail', 'second');
  check(
    isDeepStrictEqual(batch, [
      success(0, 'first'),
      { key: 'item-1', error: failure, counts: [null, null, null, null] },
      success(2, 'second', 20),
    ]),
    'Continue mode results, usage or pairing',
  );
  await idle();
  await errors(credential, parse);
  const retried = await send(workflow, 'retry', 'second', 'unreported', 'partial');
  check(
    (await stats()).retryAttempts === 2 &&
      isDeepStrictEqual(retried.slice(0, 2), [success(0, 'retry'), success(1, 'second', 20)]),
    'Retry count or usage',
  );
  // Pi normalizes a missing Responses usage block to a complete zero report.
  check(
    isDeepStrictEqual(retried[2]?.usage, {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      complete: true,
    }),
    'Unexpected normalized usage',
  );
  check(
    isDeepStrictEqual(retried[3], {
      key: 'item-3',
      output: 'partial',
      counts: [10, null, null, false],
      usage: {
        input: 8,
        inputTokens: 10,
        cacheRead: 2,
        cacheWrite: 0,
        reasoning: 0,
        complete: false,
      },
    }),
    'Unexpected partial usage',
  );
  const before = await stats();
  const large = await send(workflow, 'x'.repeat(900000), 'x'.repeat(1048576));
  check(
    isDeepStrictEqual(large[0], success(0, 'long')) &&
      large[1].error === 'Quasit job exceeded a worker limit.' &&
      (await stats()).calls === before.calls + 1,
    'Frame limit',
  );
  await idle();
  await parallel(workflow);
  await cancel(credential);
  const deadline = await publish(credential, {
    batch: true,
    chat: true,
    proceed: true,
    timeoutSeconds: 1,
  });
  const beforeTimeout = await stats();
  const timed = await send(deadline, 'hold-timeout', 'second');
  check(
    timed[0].error === 'Quasit request timed out.' &&
      isDeepStrictEqual(timed[1], success(1, 'second', 20)),
    'Per-item deadline',
  );
  await idle();
  const afterTimeout = await stats();
  check(
    afterTimeout.calls === beforeTimeout.calls + 2 &&
      afterTimeout.aborted === beforeTimeout.aborted + 1,
    'Deadline did not abort the first inference and dispatch the next item',
  );
  globalThis.console.log(
    'n8n workflows passed: pairing, usage, both error modes, limits, concurrency, cancellation and timeout',
  );
}
