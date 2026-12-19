import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { check, metrics, request, setup } from './n8n.mjs';

import { connectedMcp } from './connected-mcp.mjs';
import { connectedTable } from './connected-table.mjs';
import { disconnect } from './disconnect.mjs';
import { publish } from './workflow.mjs';
import { workflows } from './scenarios.mjs';
import { structured } from './structured.mjs';
import { sdkScenarios } from './sdk.mjs';
import { idle } from './observe.mjs';

const root = '/opt/n8n/custom/n8n-nodes-quasit';
const extension = createRequire(root + '/dist/nodes/Quasit/execute.js');
const host = createRequire('/usr/local/lib/node_modules/n8n/package.json');
check(
  extension.resolve('n8n-workflow') === host.resolve('n8n-workflow'),
  'Incorrect workflow peer',
);
check(
  !readdirSync(root + '/node_modules/.pnpm').some((name) => name.includes('earendil-works')),
  'Found Pi',
);

const credential = await setup();
check((await metrics())('sessions_opened_total') === 0, 'Discovery opened a session');
const { webhook } = await publish(credential);
const result = await request(webhook, { prompt: 'smoke' });
check(result.length === 1 && result[0].output === 'synthetic answer', 'Unexpected text result');
const read = await metrics();
check(
  read('sessions_opened_total') === 1 && read('active_sessions') === 0,
  'Unexpected session count',
);

const { parse } = host('flatted');
await workflows(credential, parse);
await structured(credential, parse);
await connectedMcp(credential, parse);
await connectedTable(credential, parse);
await disconnect();
await sdkScenarios(extension('@quasit/client'));
await idle();
const final = await metrics();
check(
  final('sessions_opened_total') === final('sessions_closed_total') &&
    final('cleanup_failures_total') === 0,
  'Worker did not clean up all sessions',
);
