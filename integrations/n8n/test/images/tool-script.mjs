// Drive the packaged provider by the current session's calls and tool results.
// n8n returns JSON text, serialized once more by the worker's tool boundary.
function result(reply) {
  const rows = JSON.parse(JSON.parse(reply.output));
  if (rows.length !== 1) throw new Error('Expected one tool result');
  return rows[0];
}

export function toolReply(prompt, tools, input, call, message) {
  const [, action, key, scope] = prompt.split(':');
  const replies = input.filter((entry) => entry.type === 'function_call_output');
  const names = tools
    .map((tool) => tool.name)
    .sort()
    .join();

  if (action === 'table') {
    if (names !== 'Lookup,Upsert') throw new Error('Unexpected table tools');
    if (!replies.length) return call('Upsert', { label: key });
    if (result(replies[0]).label !== key) throw new Error('Unexpected upsert');
    if (replies.length === 1) return call('Lookup', { label: key });
    return message(result(replies[1]).label);
  }
  if (action === 'mixed' || action === 'repair') {
    if (names !== 'Upsert,submit_response') throw new Error('Unexpected structured tools');
  }
  if (action === 'mixed') {
    if (replies.length) return call('submit_response', { output: 'M' });
    return [call('Upsert', { label: key }), call('submit_response', { output: 'X' })];
  }
  if (action === 'repair') {
    if (!replies.length) return call('Upsert', { label: key });
    if (result(replies[0]).label !== key) throw new Error('Missing write before repair');
    return call('submit_response', { output: '📦' });
  }

  if (action === 'forbidden') {
    if (names !== 'catalog_read') throw new Error('Unexpected write permission');
    return replies.length ? message('denied') : call('catalog_write', { key });
  }
  const expected = scope === 'selected' ? 'catalog_' + action : 'catalog_read,catalog_write';
  if (names !== expected) throw new Error('Unexpected MCP selection');
  return replies.length ? message(result(replies[0]).text) : call('catalog_' + action, { key });
}
