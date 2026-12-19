// Preload only in the disposable worker. Never forward a provider request.
import { createServer } from 'node:http';
import process from 'node:process';
import { zstdDecompressSync } from 'node:zlib';

import { toolReply } from './tool-script.mjs';

let callId = 0;
const stats = { calls: 0, waiting: 0, aborted: 0, retryAttempts: 0 };
const pending = new Set();
// NODE_OPTIONS also applies to the container health check.
if (process.argv[1]?.endsWith('/dist/main.js'))
  createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/release') {
      for (const resume of pending) resume();
    }
    res.end(JSON.stringify(stats));
  })
    .listen(9465)
    .unref();

function hold(signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    stats.waiting++;
    function finish() {
      signal.removeEventListener('abort', abort);
      pending.delete(finish);
      stats.waiting--;
      resolve();
    }
    function abort() {
      stats.aborted++;
      reject(signal.reason);
      finish();
    }
    signal.addEventListener('abort', abort, { once: true });
    pending.add(finish);
  });
}

function call(name, args) {
  return {
    id: 'fc_' + ++callId,
    call_id: 'call_' + callId,
    type: 'function_call',
    name,
    arguments: JSON.stringify(args),
  };
}

function message(text) {
  return {
    id: 'msg_' + stats.calls,
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text }],
  };
}

function stream(items, usage) {
  const output = Array.isArray(items) ? items : [items];
  const events = [
    ...output.map((item, output_index) => ({
      type: 'response.output_item.done',
      output_index,
      item,
    })),
    {
      type: 'response.completed',
      response: { id: 'resp_' + stats.calls, status: 'completed', output, usage },
    },
  ];
  return new globalThis.Response(
    events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

delete globalThis.WebSocket;
globalThis.fetch = async (url, { body, headers, signal }) => {
  if (String(url) !== 'https://api.openai.com/v1/responses') throw new Error('Unexpected request');
  const raw =
    headers.get('content-encoding') === 'zstd' ? zstdDecompressSync(body).toString() : body;
  const { input, tools } = JSON.parse(raw);
  const users = input.filter((entry) => entry.role === 'user');
  const text = users[0]?.content;
  const prompt = typeof text === 'string' ? text : text?.[0]?.text;
  stats.calls++;
  if (!prompt || (users.length !== 1 && prompt !== 'structured-text') || prompt === 'fail') {
    return globalThis.Response.json(
      { error: { message: 'private-fixture-error' } },
      { status: 400 },
    );
  }
  if (prompt === 'retry' && stats.retryAttempts++ === 0) {
    return globalThis.Response.json(
      { error: { message: 'busy' } },
      { status: 503, headers: { 'retry-after': '1' } },
    );
  }
  if (prompt.startsWith('hold-')) await hold(signal);
  const n = prompt === 'second' ? 20 : 10;
  const usage = {
    input_tokens: n,
    input_tokens_details: { cached_tokens: 2 },
    output_tokens: n / 2,
    total_tokens: n * 1.5,
  };
  // Pi fills omitted fields with zero. Invalid counters instead exercise the
  // worker's partial-report path without stubbing out the SDK or adapter.
  if (prompt === 'partial') {
    usage.output_tokens = -1;
    usage.total_tokens = -1;
  }
  if (prompt.startsWith('tool:')) {
    return stream(toolReply(prompt, tools, input, call, message), usage);
  }
  const reply = input.find((entry) => entry.type === 'function_call_output');
  if (prompt === 'structured-text') return stream(message('{"output":"T"}'), usage);
  if (prompt.startsWith('structured-')) {
    const values = {
      'structured-plain': { output: 'A', usage: 'domain' },
      'structured-nested': { output: 'N', rows: [[1, null], [2]] },
      'structured-transform': { output: 'B', extra: true },
      'structured-correct': { output: reply ? 'C' : 'invalid' },
      'structured-exhaust': { output: 'invalid' },
      'structured-repair': { output: reply ? '📦' : 'invalid' },
    };
    return stream(call('submit_response', values[prompt]), usage);
  }
  if (prompt === 'correct' || prompt === 'exhaust') {
    return stream(
      call('submit_response', { count: reply && prompt === 'correct' ? 7 : '7' }),
      usage,
    );
  }
  if (prompt === 'callback') {
    return stream(reply ? message(JSON.parse(reply.output)) : call('fixture', {}), usage);
  }
  const output = prompt === 'smoke' ? 'synthetic answer' : prompt.length > 1000 ? 'long' : prompt;
  return stream(message(output), prompt === 'unreported' ? undefined : usage);
};
