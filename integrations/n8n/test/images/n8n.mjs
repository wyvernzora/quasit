import { readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

const origin = 'http://127.0.0.1:5678';
let cookie = '';

export function check(condition, label) {
  if (!condition) throw new Error(label);
}

export async function request(path, body, retries = 20) {
  const response = await globalThis.fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      ...(path.startsWith('/webhook/') ? {} : { cookie }),
    },
    body: JSON.stringify(body),
    signal: globalThis.AbortSignal.timeout(30000),
  });
  // Activation can return before n8n registers the webhook. Never replay a started job.
  if (
    response.status === 404 &&
    path.startsWith('/webhook/') &&
    retries > 0 &&
    (await response.text()).includes('is not registered')
  ) {
    await setTimeout(250);
    return request(path, body, retries - 1);
  }
  check(response.ok, path + ' HTTP ' + response.status);
  if (path.startsWith('/rest/'))
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  try {
    return await response.json();
  } catch {
    throw new Error('Invalid n8n response for ' + path);
  }
}

export const endpoint = {
  host: 'worker',
  port: 7421,
  ca: readFileSync('/cert', 'utf8'),
  token: 'synthetic-worker-secret-for-local-smoke',
};

export async function setup() {
  for (let i = 0; i < 90; i++) {
    if (await request('/healthz/readiness').catch(() => false)) break;
    await setTimeout(1000);
  }
  await request('/rest/owner/setup', {
    email: 'owner@example.invalid',
    firstName: 'Synthetic',
    lastName: 'Owner',
    password: 'Disposable123!',
  });
  const nodes = await request('/types/nodes.json');
  const credentials = await request('/types/credentials.json');
  for (const name of ['CUSTOM.quasit', 'CUSTOM.acpAgent'])
    check(
      nodes.some((node) => node.name === name),
      name + ' missing',
    );
  for (const name of ['quasitApi', 'acpAgentApi'])
    check(
      credentials.some((credential) => credential.name === name),
      name + ' missing',
    );

  const name = 'Synthetic worker';
  const type = 'quasitApi';
  const data = { ...endpoint, tls: true };
  const {
    data: { id },
  } = await request('/rest/credentials', { name, type, data });
  const projectId = (await request('/rest/projects/personal')).data.id;
  const options = await request('/rest/dynamic-node-parameters/options', {
    projectId,
    credentials: { quasitApi: { id, name } },
    currentNodeParameters: {},
    nodeTypeAndVersion: { name: 'CUSTOM.quasit', version: 1 },
    path: 'worker',
    methodName: 'getWorkers',
  });
  check(
    options.data.some((option) => option.value === 'general'),
    'Credential discovery failed',
  );
  return { id, name };
}

export async function metrics() {
  const response = await globalThis.fetch('http://worker:9464/metrics');
  const text = await response.text();
  return (name) => Number(text.match(new RegExp('^quasit_' + name + ' (\\d+)$', 'm'))?.[1]);
}
