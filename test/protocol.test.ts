import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import { expect, test } from 'vitest';
import { MAX_FRAME, Peer } from '@quasit/protocol';

test('JSON-RPC accepts split UTF-8 and coalesced frames and bounds unterminated input', async () => {
  const server = createServer(
    (socket) =>
      new Peer(socket, {
        'models/list': ({ worker }) => [{ id: worker, reasoningEfforts: ['off'] }],
      }),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No TCP address');
  const socket = createConnection(address.port, '127.0.0.1');
  try {
    const bytes = Buffer.from(
      '{"jsonrpc":"2.0","method":"models/list","id":1,"params":{"worker":"日"}}\n',
    );
    const index = bytes.indexOf('日');
    const lines: string[] = [];
    const complete = Promise.withResolvers<boolean>();
    socket.setEncoding('utf8');
    let data = '';
    socket.on('data', (text: string) => {
      data += text;
      while (data.includes('\n')) {
        const end = data.indexOf('\n');
        lines.push(data.slice(0, end));
        data = data.slice(end + 1);
      }
      if (lines.length === 2) complete.resolve(true);
    });
    socket.write(bytes.subarray(0, index + 1));
    await once(socket, 'connect');
    socket.write(
      Buffer.concat([
        bytes.subarray(index + 1),
        Buffer.from('{"jsonrpc":"2.0","method":"unknown","id":2,"params":{}}\n'),
      ]),
    );
    await complete.promise;
    expect(lines).toContain(
      '{"jsonrpc":"2.0","id":1,"result":[{"id":"日","reasoningEfforts":["off"]}]}',
    );
    expect(lines).toContain(
      '{"jsonrpc":"2.0","id":2,"error":{"code":-32601,"message":"Unknown method"}}',
    );
    const end = once(socket, 'close');
    socket.write(Buffer.alloc(MAX_FRAME, 32));
    await end;
  } finally {
    socket.destroy();
    server.close();
  }
});
