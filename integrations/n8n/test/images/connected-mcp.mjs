import { isDeepStrictEqual } from 'node:util';

import { withCatalog } from './catalog.mjs';
import { check, metrics, request } from './n8n.mjs';
import { counted, idle, itemError } from './observe.mjs';
import { send, execution, failed, success } from './scenarios.mjs';
import { publish } from './workflow.mjs';

function connect(credential, input) {
  return publish(credential, { batch: true, proceed: true, inputs: [input] });
}

async function selection(credential, version, selected) {
  await withCatalog('test', async ({ calls, input }) => {
    const workflow = await connect(credential, input(version, selected));
    const scope = selected ? 'selected' : 'all';
    await counted(2, 4, async () => {
      const items = await send(workflow, 'tool:read:first:' + scope, 'tool:write:second:' + scope);
      check(
        isDeepStrictEqual(items, [
          success(0, 'test-first', 20, 2),
          success(1, 'test-second', 20, 2),
        ]),
        'MCP ' + version + ' ' + scope + ' pairing or usage',
      );
      check(
        isDeepStrictEqual(calls, [
          { name: 'read', args: { key: 'first' } },
          { name: 'write', args: { key: 'second' } },
        ]),
        'MCP arguments or permissions',
      );
    });
    if (selected)
      await counted(1, 2, async () => {
        const denied = await send(workflow, 'tool:forbidden:not-allowed');
        check(
          calls.length === 2 && isDeepStrictEqual(denied, [success(0, 'denied', 20, 2)]),
          'Unselected MCP write ran',
        );
      });
  });
}

async function parallel(credential, a, b) {
  const left = await connect(credential, a.input(1.2));
  const right = await connect(credential, b.input(1.3));
  await counted(2, 4, async () => {
    const first = send(left, 'tool:read:blocked');
    const second = send(right, 'tool:read:blocked');
    await Promise.all([a.waitForBlocked('read'), b.waitForBlocked('read')]);
    check((await metrics())('active_sessions') === 2, 'MCP sessions did not overlap');
    check((await a.release()) === 'flushed', 'First MCP response interrupted');
    check(isDeepStrictEqual(await first, [success(0, 'A-blocked', 20, 2)]), 'First MCP route');
    check((await b.release()) === 'flushed', 'Second MCP response interrupted');
    check(isDeepStrictEqual(await second, [success(0, 'B-blocked', 20, 2)]), 'Second MCP route');
    check(a.calls.length === 1 && b.calls.length === 1, 'Repeated concurrent MCP call');
  });
}

async function cancel(credential, parse) {
  await withCatalog('cancel', async (catalog) => {
    const workflow = await connect(credential, catalog.input(1.3));
    await counted(1, 1, async () => {
      const result = failed(send(workflow, 'tool:read:blocked', 'tool:write:forbidden'));
      await catalog.waitForBlocked('read');
      const { id } = await execution(workflow, 'running');
      await request('/rest/executions/' + id + '/stop', {});
      check(await result, 'Canceled tool webhook returned success');
      await execution(workflow, 'canceled');
      await idle();
      globalThis.console.log('MCP response after cancellation:', await catalog.release());
      const { data } = await request('/rest/executions/' + id);
      const { runData } = parse(data.data).resultData;
      check(
        !runData.Downstream && catalog.calls.length === 1,
        'Unexpected downstream execution or tool call after cancellation',
      );
    });
  });
}

export async function connectedMcp(credential, parse) {
  for (const version of [1.2, 1.3]) {
    await selection(credential, version, true);
    await selection(credential, version, false);
  }
  await withCatalog('A', (a) => withCatalog('B', (b) => parallel(credential, a, b)));
  await cancel(credential, parse);
  await withCatalog('large', async ({ calls, input }) => {
    const workflow = await connect(credential, input(1.3));
    await counted(1, 1, async () => {
      const items = await send(workflow, 'tool:read:large');
      check(
        calls.length === 1 &&
          isDeepStrictEqual(items, [itemError(0, 'Quasit job exceeded a worker limit.')]),
        'MCP tool result limit',
      );
    });
  });
  globalThis.console.log(
    'MCP Client Tools passed: selected and full catalogs, isolation, cancellation and result limit',
  );
}
