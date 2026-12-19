// A local Chat Completions endpoint for n8n's own LangChain model and retry chain.
import { once } from 'node:events';
import { createServer } from 'node:http';

import { check, request } from './n8n.mjs';

export async function withRepairModel(run) {
  const model = { calls: 0, pending: 0, invalid: false, mode: 'repair' };
  const server = createServer(async (req, res) => {
    model.calls++;
    let input;
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) body += chunk;
      input = JSON.parse(body).messages.at(-1).content;
    } catch {
      // Never print a request body or a JSON parser diagnostic.
    }
    if (req.url !== '/v1/chat/completions' || typeof input !== 'string' || !input.includes('📦')) {
      model.invalid = true;
      return res.writeHead(400).end();
    }
    if (model.mode === 'hold') {
      model.pending++;
      res.once('close', () => model.pending--);
      return;
    }
    const content =
      model.mode === 'invalid' ? 'private-invalid-repair' : '{"output":{"output":"R"}}';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'chatcmpl-fixture',
        object: 'chat.completion',
        created: 1,
        model: 'gpt-4.1',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage:
          model.mode === 'unreported'
            ? undefined
            : { prompt_tokens: 13, completion_tokens: 4, total_tokens: 17 },
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/v1';
    const name = 'Synthetic repair';
    const {
      data: { id },
    } = await request('/rest/credentials', {
      name,
      type: 'openAiApi',
      data: { apiKey: 'synthetic', url },
    });
    const node = {
      name: 'Repair',
      type: '@n8n/n8n-nodes-langchain.lmChatOpenAi',
      typeVersion: 1.3,
      credentials: { openAiApi: { id, name } },
      parameters: {
        model: { __rl: true, mode: 'list', value: 'gpt-4.1' },
        responsesApiEnabled: false,
        options: { maxRetries: 0 },
      },
    };
    await run(model, node);
    check(!model.invalid, 'Unexpected repair request');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
