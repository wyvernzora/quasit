import { randomUUID } from 'node:crypto';
import { request } from './n8n.mjs';

export async function publish(
  credential,
  {
    batch = false,
    chat = false,
    proceed = false,
    timeoutSeconds = 15,
    parameters = {},
    inputs = [],
  } = {},
) {
  const nodes = [
    {
      name: 'Quasit',
      type: 'CUSTOM.quasit',
      typeVersion: 1,
      credentials: { quasitApi: credential },
      onError: proceed ? 'continueRegularOutput' : 'stopWorkflow',
      parameters: {
        ...parameters,
        worker: 'general',
        model: 'openai/gpt-4.1',
        options: { timeoutSeconds },
        promptType: chat ? 'auto' : 'define',
        prompt: batch ? '={{ $json.chatInput }}' : '={{ $json.body.prompt }}',
      },
    },
  ];
  if (batch) {
    nodes.unshift({
      name: 'Items',
      type: 'n8n-nodes-base.splitOut',
      typeVersion: 1,
      parameters: { fieldToSplitOut: 'body.items', include: 'noOtherFields', options: {} },
    });
    nodes.push({
      name: 'Downstream',
      type: 'n8n-nodes-base.set',
      typeVersion: 3.4,
      parameters: {
        mode: 'raw',
        jsonOutput:
          '={{ ({ key: $("Items").item.json.key, output: $json.output, error: $json.error, usage: $json.usage, repairUsage: $json.repairUsage, counts: [$json.usage?.inputTokens, $json.usage?.outputTokens, $json.usage?.totalTokens, $json.usage?.complete] }) }}',
        options: {},
      },
    });
  }
  return publishWebhook(nodes, inputs);
}

export async function publishWebhook(steps, inputs = []) {
  const path = randomUUID();
  const nodes = [
    {
      name: 'Start',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      webhookId: path,
      parameters: {
        path,
        httpMethod: 'POST',
        responseMode: 'lastNode',
        responseData: 'allEntries',
      },
    },
    ...steps,
  ];
  const connections = {};
  for (let i = 1; i < nodes.length; i++) {
    connections[nodes[i - 1].name] = { main: [[{ node: nodes[i].name, type: 'main', index: 0 }]] };
  }
  for (const { node, target, connection } of inputs) {
    nodes.push(node);
    connections[node.name] = { [connection]: [[{ node: target, type: connection, index: 0 }]] };
  }
  const { data } = await request('/rest/workflows', {
    name: path,
    nodes: nodes.map((node, i) => ({ id: randomUUID(), position: [i * 200, 0], ...node })),
    connections,
    settings: { executionOrder: 'v1' },
  });
  await request('/rest/workflows/' + data.id + '/activate', { versionId: data.versionId });
  return { webhook: '/webhook/' + path, id: data.id };
}
