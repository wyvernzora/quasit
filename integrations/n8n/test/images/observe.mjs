import { setTimeout } from 'node:timers/promises';
import { check, metrics } from './n8n.mjs';

export async function until(read, label) {
  for (let i = 0; i < 100; i++) {
    const result = await read();
    if (result) return result;
    await setTimeout(100);
  }
  throw new Error('Timed out: ' + label);
}

export async function stats(release = false) {
  const response = await globalThis.fetch('http://worker:9465/' + (release ? 'release' : ''), {
    method: release ? 'POST' : 'GET',
    signal: globalThis.AbortSignal.timeout(3000),
  });
  return response.json();
}

export async function idle() {
  await until(async () => (await metrics())('active_sessions') === 0, 'session cleanup');
  check((await stats()).waiting === 0, 'Unfinished provider request');
}

export async function counted(sessions, calls, run) {
  const before = await stats();
  const opened = (await metrics())('sessions_opened_total');
  await run();
  await idle();
  check((await stats()).calls === before.calls + calls, 'Unexpected worker attempts');
  const after = await metrics();
  check(after('cleanup_failures_total') === 0, 'Worker session cleanup failed');
  check(after('sessions_opened_total') === opened + sessions, 'Unexpected worker session replay');
}

export function itemError(index, message) {
  return { key: 'item-' + index, error: message, counts: [null, null, null, null] };
}
