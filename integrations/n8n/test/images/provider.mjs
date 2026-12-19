// Intercept Pi's HTTP transport in the disposable worker only. No outbound network.
delete globalThis.WebSocket;
globalThis.fetch = async (url) => {
  if (String(url) !== 'https://api.openai.com/v1/responses') throw new Error('Unexpected request');
  const item = {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: 'synthetic answer' }],
  };
  const events = [
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'resp_1', status: 'completed', output: [item] } },
  ];
  return new globalThis.Response(
    events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
};
