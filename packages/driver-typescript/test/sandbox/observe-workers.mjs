import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { setImmediate } from 'node:timers/promises';

import { runSandbox } from '@quasit/driver-typescript';

const live = new Set();
let created = 0;
createHook({
  init(id, type) {
    if (type === 'WORKER') {
      live.add(id);
      created++;
    }
  },
  destroy(id) {
    live.delete(id);
  },
}).enable();

const cases = [
  ['success', 'return true'],
  ['exception', 'throw Error()', 'execution'],
  ['allocation', 'return new ArrayBuffer(4 * 1024 * 1024).byteLength', 'execution'],
  ['cancellation', 'return tools.stop({})', 'cancelled'],
  ['CPU', 'while (true) {}', 'cpu'],
  ['deadline', 'return tools.wait({})', 'timeout'],
];

for (const [name, body, code] of cases) {
  const controller = new globalThis.AbortController();
  const result = runSandbox({
    source: `export default (_, {tools}) => { ${body} }`,
    input: null,
    signal: controller.signal,
    tools: {
      stop() {
        controller.abort();
        return null;
      },
      wait: () => Promise.withResolvers().promise,
    },
    limits: { cpuMs: 100, timeoutMs: name === 'deadline' ? 300 : 2000, memoryBytes: 1024 * 1024 },
  });
  if (code) {
    await assert.rejects(result, { code });
  } else {
    assert.equal(await result, true);
  }
  // Node delivers async_hooks destruction notifications on a subsequent turn.
  await setImmediate();
  await setImmediate();
  assert.equal(live.size, 0, `worker survived ${name}`);
}
assert.equal(created, cases.length);
