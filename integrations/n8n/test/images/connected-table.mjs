import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { check, request } from './n8n.mjs';
import { counted, itemError } from './observe.mjs';
import { withRepairModel } from './repair-model.mjs';
import { send, execution, success } from './scenarios.mjs';
import { parser } from './structured.mjs';
import { publish } from './workflow.mjs';

const placeholder = "={{ /*n8n-auto-generated-fromAI-override*/ $fromAI('label', ``, 'string') }}";
function tableTool(name, id, operation, value = placeholder) {
  const parameters = {
    resource: 'row',
    operation,
    dataTableId: { __rl: true, mode: 'id', value: id },
    descriptionType: 'manual',
    toolDescription: 'Table fixture',
    filters: { conditions: [{ keyName: 'label', condition: 'eq', keyValue: placeholder }] },
    ...(operation === 'get'
      ? { returnAll: true }
      : { columns: { mappingMode: 'defineBelow', value: { label: value } }, options: {} }),
  };
  return {
    node: { name, type: 'n8n-nodes-base.dataTableTool', typeVersion: 1.1, parameters },
    target: 'Quasit',
    connection: 'ai_tool',
  };
}

// A repeated upsert can leave identical rows. Count actual subnode runs as well.
async function effects(workflow, parse, writes, reads = []) {
  const { id } = await execution(workflow, 'success');
  const { data } = await request('/rest/executions/' + id);
  const { runData } = parse(data.data).resultData;
  for (const [name, expected] of [
    ['Upsert', writes],
    ['Lookup', reads],
  ]) {
    const labels = (runData[name] ?? []).map(
      (entry) => entry.data.ai_tool[0][0].json.response[0].label,
    );
    check(isDeepStrictEqual(labels, expected), 'Unexpected ' + name + ' executions');
  }
}

export async function connectedTable(credential, parse) {
  const project = (await request('/rest/projects/personal')).data.id;
  const tables = '/rest/projects/' + project + '/data-tables';
  const {
    data: { id },
  } = await request(tables, {
    name: 'Case' + randomUUID().slice(0, 8),
    columns: [{ name: 'label', type: 'string' }],
  });
  const upsert = tableTool('Upsert', id, 'upsert');
  const get = tableTool('Lookup', id, 'get');
  const batch = (write) =>
    publish(credential, { batch: true, proceed: true, inputs: [write, get] });
  const unsafe = await batch(tableTool('Upsert', id, 'upsert', '={{ $json.key }}'));
  await counted(0, 0, async () => {
    const error =
      "A connected tool may use the first item's data for every call. Use Loop Over Items with Batch Size 1, or use static settings and simple $fromAI arguments.";
    const items = await send(unsafe, 'tool:table:first', 'tool:table:second');
    check(
      isDeepStrictEqual(items, [itemError(0, error), itemError(1, error)]),
      'Unsafe batch guard',
    );
    await effects(unsafe, parse, []);
  });

  const mixed = await parser(credential, undefined, { tools: [upsert] });
  await counted(1, 2, async () => {
    const items = await send(mixed, 'tool:mixed:forbidden');
    check(isDeepStrictEqual(items, [success(0, { output: 'M' }, 20, 2)]), 'Mixed batch correction');
    await effects(mixed, parse, []);
  });
  const rows = async () =>
    (await request(tables + '/' + id + '/rows')).data.data.map((row) => row.label).sort();
  check((await rows()).length === 0, 'Unexpected Data Table write');

  const workflow = await batch(upsert);
  await counted(2, 6, async () => {
    const items = await send(workflow, 'tool:table:first', 'tool:table:second');
    check(
      isDeepStrictEqual(items, [success(0, 'first', 30, 3), success(1, 'second', 30, 3)]),
      'Table results or pairing',
    );
    await effects(workflow, parse, ['first', 'second'], ['first', 'second']);
  });

  await withRepairModel(async (model, node) => {
    const repair = await parser(credential, node, { tools: [upsert] });
    await counted(1, 2, async () => {
      const items = await send(repair, 'tool:repair:repaired');
      const repairUsage = { inputTokens: 13, outputTokens: 4, totalTokens: 17, complete: true };
      check(
        model.calls === 1 &&
          isDeepStrictEqual(items, [{ ...success(0, { output: 'R' }, 20, 2), repairUsage }]),
        'Repair after write',
      );
      await effects(repair, parse, ['repaired']);
    });
  });
  check(
    isDeepStrictEqual(await rows(), ['first', 'repaired', 'second']),
    'Unexpected persisted rows',
  );
  globalThis.console.log(
    'Data Table Tool passed: batch guard, upsert and read, mixed submission and repair without replay',
  );
}
