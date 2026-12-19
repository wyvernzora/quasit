// Preload in a disposable worker process. Force Pi's SSE transport and intercept
// every fetch, including token rotation. Only synthetic requests cross the IPC pipe.
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import process from 'node:process';
import { zstdDecompressSync } from 'node:zlib';

function reply() {
  const item = {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: 'ok' }],
  };
  const events = [
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'resp_1', status: 'completed', output: [item] } },
  ];
  return new globalThis.Response(
    events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  );
}

delete globalThis.WebSocket;
globalThis.fetch = async (url, options) => {
  const { body, headers } = options;
  if (url === 'https://auth.openai.com/oauth/token') {
    process.send({ grant: body.get('grant_type'), refresh: body.get('refresh_token') });
    if (body.get('refresh_token') !== 'private-refresh')
      return globalThis.Response.json(
        { error: 'invalid_grant', error_description: 'private-error' },
        { status: 400 },
      );
    // Hold the credential lock until the test confirms both prompts reached the worker.
    await once(process, 'message', { signal: options.signal });
    const claims = { 'https://api.openai.com/auth': { chatgpt_account_id: 'private-account' } };
    const access =
      'private-access.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.rotated';
    return globalThis.Response.json({
      access_token: access,
      refresh_token: 'private-rotated',
      expires_in: 3600,
    });
  }
  if (url === 'https://chatgpt.com/backend-api/codex/responses') {
    const json =
      headers.get('content-encoding') === 'zstd' ? zstdDecompressSync(body).toString() : body;
    const { input, model, reasoning } = JSON.parse(json);
    const authorization = headers.get('authorization');
    process.send({
      authorization,
      account: headers.get('chatgpt-account-id'),
      input,
      model,
      effort: reasoning?.effort,
    });
    if (authorization?.endsWith('.rejected'))
      return globalThis.Response.json({ error: { message: 'private-error' } }, { status: 401 });
    return reply();
  }
  throw new Error('Unexpected provider request');
};
