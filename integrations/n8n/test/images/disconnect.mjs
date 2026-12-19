import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import { isDeepStrictEqual } from 'node:util';

import { withCatalog } from './catalog.mjs';
import { check, endpoint, request } from './n8n.mjs';
import { counted, itemError } from './observe.mjs';
import { send } from './scenarios.mjs';
import { publish } from './workflow.mjs';

// Pass TLS bytes unchanged. Only this workflow uses the relay, so dropping the
// transport doesn't restart the shared worker or disturb other scenarios.
export async function disconnect() {
  const sockets = new Set();
  let connections = 0;
  const relay = createServer((client) => {
    connections++;
    const worker = connect(endpoint.port, endpoint.host);
    for (const socket of [client, worker]) {
      sockets.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => {
        sockets.delete(socket);
        client.destroy();
        worker.destroy();
      });
    }
    client.pipe(worker).pipe(client);
  });
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  try {
    const name = 'Disposable worker relay';
    const {
      data: { id },
    } = await request('/rest/credentials', {
      name,
      type: 'quasitApi',
      data: {
        ...endpoint,
        tls: true,
        servername: endpoint.host,
        host: '127.0.0.1',
        port: relay.address().port,
      },
    });
    await withCatalog('write', async (catalog) => {
      const workflow = await publish(
        { id, name },
        { batch: true, proceed: true, inputs: [catalog.input(1.3)] },
      );
      await counted(1, 1, async () => {
        const pending = send(workflow, 'tool:write:blocked');
        await catalog.waitForBlocked('write');
        for (const socket of sockets) socket.destroy();
        const items = await pending;
        globalThis.console.log('MCP response after worker disconnect:', await catalog.release());
        const error =
          'Quasit connection lost. The job or a tool action may have completed. Check before retrying.';
        check(isDeepStrictEqual(items, [itemError(0, error)]), 'Missing uncertain outcome');
        check(
          connections === 1 &&
            isDeepStrictEqual(catalog.calls, [{ name: 'write', args: { key: 'blocked' } }]),
          'Reconnected or replayed a write',
        );
      });
    });
  } finally {
    relay.close();
    for (const socket of sockets) socket.destroy();
  }
  globalThis.console.log('Disconnected after one MCP write with no replay');
}
