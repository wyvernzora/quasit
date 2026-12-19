import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';

import { mcpServer } from './mcp-server.mjs';
import { check } from './n8n.mjs';
import { until } from './observe.mjs';

const tools = ['read', 'write'].map((name) => ({
  name,
  description: name + ' fixture',
  inputSchema: {
    type: 'object',
    properties: { key: { type: 'string' } },
    required: ['key'],
    additionalProperties: false,
  },
}));

// Each server exposes identical tools but returns its own label. Keep a record
// of every effect, including requests whose client disconnects before the reply.
export async function withCatalog(label, run) {
  const calls = [];
  const gate = Promise.withResolvers();
  let outcome;
  const server = mcpServer(tools, async (name, args, response) => {
    calls.push({ name, args });
    if (args.key === 'large') return 'x'.repeat(262144);
    if (args.key === 'blocked') {
      // The client can disconnect while the handler is still waiting at the gate.
      response.once('close', () => {
        outcome = response.writableFinished ? 'flushed' : 'closed before flush';
      });
      await gate.promise;
    }
    return label + '-' + args.key;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  function release() {
    gate.resolve();
    return until(() => outcome, 'blocked MCP response to close');
  }
  async function waitForBlocked(name) {
    await until(() => calls.length > 0, 'MCP dispatch');
    check(
      isDeepStrictEqual(calls, [{ name, args: { key: 'blocked' } }]),
      'Expected one blocked MCP ' + name,
    );
  }
  function input(typeVersion, selected = false) {
    const node = {
      name: 'catalog',
      type: '@n8n/n8n-nodes-langchain.mcpClientTool',
      typeVersion,
      parameters: {
        endpointUrl: 'http://127.0.0.1:' + server.address().port + '/mcp',
        authentication: 'none',
        serverTransport: 'httpStreamable',
        include: selected ? 'selected' : 'all',
        ...(selected && { includeTools: '={{ $json.key === "item-0" ? ["read"] : ["write"] }}' }),
        options: {},
      },
    };
    return { node, target: 'Quasit', connection: 'ai_tool' };
  }
  try {
    await run({ calls, input, waitForBlocked, release });
  } finally {
    gate.resolve();
    server.close();
    server.closeAllConnections();
  }
}
