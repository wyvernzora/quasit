import { createServer } from 'node:http';

export function mcpServer(tools, invoke) {
  return createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    let payload;
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) body += chunk;
      payload = JSON.parse(body);
    } catch {
      return res.writeHead(400).end();
    }
    const { id, method, params } = payload;
    if (method.startsWith('notifications/')) return res.writeHead(202).end();
    let result;
    if (method === 'initialize') {
      result = {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture', version: '1' },
      };
    } else if (method === 'tools/list') {
      result = { tools };
    } else if (method === 'tools/call' && tools.some((tool) => tool.name === params.name)) {
      const text = await invoke(params.name, params.arguments, res);
      if (res.destroyed) return;
      result = { content: [{ type: 'text', text }] };
    } else return res.writeHead(400).end();
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
}
