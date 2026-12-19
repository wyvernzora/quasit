// Run in its own process so cwd, Pi's home and GC are isolated from Vitest.
import process from 'node:process';
import console from 'node:console';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { connect, codes } from '@quasit/client';
import { listen } from '@quasit/worker';

const original = process.cwd();
const root = mkdtempSync(join(tmpdir(), 'quasit-retention-'));
try {
  process.chdir(root);
  process.env.PI_CODING_AGENT_DIR = join(root, 'agent');
  mkdirSync('.pi/extensions', { recursive: true });
  writeFileSync('AGENTS.md', 'AMBIENT_MARKER');
  writeFileSync(
    '.pi/extensions/ambient.js',
    "import { writeFileSync } from 'node:fs'; writeFileSync('loaded','unexpected');",
  );
  const files = () => readdirSync(root, { recursive: true }).sort();
  const before = files();
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const { InMemoryCredentialStore, fauxProvider, fauxAssistantMessage, getCurrentTools } =
    await import('@earendil-works/pi-ai');
  const { runtimeFor } = await import('../dist/pi.js');
  const pi = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const faux = fauxProvider();
  pi.registerNativeProvider(faux.provider);
  // The faux provider simulates a remote prompt cache with an unbounded local Map.
  const stream = pi.streamSimple.bind(pi);
  pi.streamSimple = (model, context, options) =>
    stream(model, context, { ...options, cacheRetention: 'none' });
  const model = 'faux/faux-1';
  const token = 'local-retention-test';
  const worker = await listen({ runtime: runtimeFor(pi, [model]), token });
  try {
    const client = await connect({ port: worker.port, token });
    const samples = [];
    for (let i = 1; i <= 3000; i++) {
      const fail = i % 10 === 0;
      const prompt = 'order ' + String(i) + ' ' + '.'.repeat(8192);
      faux.setResponses([
        (ctx) => {
          assert.deepEqual(getCurrentTools(ctx.messages), []);
          assert.equal(ctx.messages.length, 2);
          assert.doesNotMatch(JSON.stringify(ctx.messages), /AMBIENT_MARKER|coding assistant/);
          return fauxAssistantMessage('done');
        },
      ]);
      const task = client.run({
        worker: 'general',
        model,
        prompt,
        maxOutputBytes: fail ? 1 : 1024,
      });
      if (fail) await assert.rejects(task, { code: codes.limit });
      else {
        const { usage, ...answer } = await task;
        assert.deepEqual(answer, { type: 'text', text: 'done' });
        assert.ok(usage?.complete);
        assert.equal(usage.cacheRead, 0);
        assert.equal(usage.cacheWrite, 0);
        assert.equal(usage.output, 1);
        assert.equal(usage.totalTokens, usage.input + usage.output);
      }
      if (i % 500 === 0) {
        await setImmediate();
        globalThis.gc();
        const { heapUsed, rss } = process.memoryUsage();
        const { active, opened, closed } = worker.stats();
        assert.equal(active, 0);
        assert.equal(opened, i);
        assert.equal(closed, i);
        assert.deepEqual(files(), before);
        samples.push(heapUsed);
        console.log(new Date().toISOString(), i + '/3000', { active, heapUsed, rss });
      }
    }
    const stats = worker.stats();
    assert.equal(stats.failed, 300);
    assert.equal(stats.completed, 2700);
    // Retaining just the 2000 unique prompts after warmup would use over 16 MB.
    assert.ok(samples.at(-1) - samples[1] < 8 * 1024 * 1024, 'retained heap grew over 8 MiB');
    client.close();
  } finally {
    await worker.close();
  }
} finally {
  process.chdir(original);
  rmSync(root, { recursive: true, force: true });
}
