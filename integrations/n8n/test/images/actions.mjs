// Run real standalone n8n actions inside an SDK callback. The MCP endpoint and
// Data Table live only in this test's editor container.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { check, request } from './n8n.mjs';
import { publishWebhook } from './workflow.mjs';

function mcpServer(onRead) {
  return createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (method === 'notifications/initialized') return res.writeHead(202).end();
    let result;
    if (method === 'initialize') {
      result = {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' },
      };
    } else if (method === 'tools/list') {
      result = {
        tools: [
          {
            name: 'read',
            description: 'Read fixture',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      };
    } else if (method === 'tools/call' && params.name === 'read') {
      onRead();
      result = { content: [{ type: 'text', text: 'synthetic-row' }] };
    } else return res.writeHead(400).end();
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
}

export async function withActions(run) {
  const project = (await request('/rest/projects/personal')).data.id;
  const tables = '/rest/projects/' + project + '/data-tables';
  const { data } = await request(tables, {
    name: 'Fixture' + randomUUID().slice(0, 8),
    columns: [{ name: 'label', type: 'string' }],
  });
  const table = { resource: 'row', dataTableId: { __rl: true, mode: 'id', value: data.id } };
  let reads = 0;
  const server = mcpServer(() => reads++);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const { webhook } = await publishWebhook([
      {
        name: 'Read MCP',
        type: '@n8n/n8n-nodes-langchain.mcpClient',
        typeVersion: 1.1,
        parameters: {
          endpointUrl: 'http://127.0.0.1:' + server.address().port + '/mcp',
          serverTransport: 'httpStreamable',
          authentication: 'none',
          tool: { __rl: true, mode: 'list', value: 'read' },
          inputMode: 'json',
          jsonInput: '{}',
          options: {},
        },
      },
      {
        name: 'Upsert',
        type: 'n8n-nodes-base.dataTable',
        typeVersion: 1.1,
        parameters: {
          ...table,
          operation: 'upsert',
          filters: {
            conditions: [{ keyName: 'label', condition: 'eq', keyValue: 'synthetic-row' }],
          },
          columns: { mappingMode: 'defineBelow', value: { label: '={{ $json.content[0].text }}' } },
          options: {},
        },
      },
      {
        name: 'Read table',
        type: 'n8n-nodes-base.dataTable',
        typeVersion: 1.1,
        parameters: { ...table, operation: 'get', returnAll: true },
      },
    ]);
    await run(async () => {
      const rows = await request(webhook, { run: true });
      check(rows.length === 1 && rows[0].label === 'synthetic-row', 'Data Table read');
    });
    check(reads === 1, 'MCP read count');
  } finally {
    server.close();
  }
}
