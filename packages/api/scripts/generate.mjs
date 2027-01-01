// Writes what is generated from openapi.yaml into src/generated: the document that is served, the whole document with the
// operations marked `x-internal`, and the types and functions of all operations. With --check it generates into
// .generate-check in the package instead, removed afterwards, and fails when that differs from
// src/generated, which it leaves as it is: a stale or hand-edited file is caught and kept.
import { execFile } from 'node:child_process';
import console from 'node:console';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

import { generate as generateTypes } from 'orval';
import { parse } from 'yaml';

const root = join(import.meta.dirname, '..');
const scratch = join(root, '.generate-check');
const redocly = join(
  dirname(createRequire(import.meta.url).resolve('@redocly/cli/package.json')),
  'bin',
  'cli.js',
);

/** Every file under `directory` by its path within it, with its text. */
async function snapshot(directory) {
  const files = new Map();
  const names = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of names)
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files.set(relative(directory, path), await readFile(path, 'utf8'));
    }
  return files;
}

const jsonText = (document) => JSON.stringify(document, null, 2) + '\n';

/** The document without what redocly.yaml has removed from it. */
async function servedDocument(into) {
  const output = join(into, 'src', 'generated', 'openapi.json');
  const environment = { REDOCLY_TELEMETRY: 'off', REDOCLY_SUPPRESS_UPDATE_NOTICE: 'true' };
  await promisify(execFile)(
    process.execPath,
    [redocly, 'bundle', 'openapi.yaml', '--output', output],
    {
      cwd: root,
      env: { ...process.env, ...environment },
    },
  );
  return JSON.parse(await readFile(output, 'utf8'));
}

/** Has the client send a negative zero as `-0`, which `JSON.stringify` writes as `0`. */
async function keepSignedZero(path) {
  const client = await readFile(path, 'utf8');
  const kept = client
    .replace('JSON.stringify(body)', 'JSON.stringify(body, signedZero)')
    .replace('import { send } from', 'import { send, signedZero } from');
  if (kept.split('signedZero').length !== 3)
    throw new Error('The client has no one place for bodies');
  await writeFile(path, kept);
}

/** Generates into `into`/src/generated, from an empty directory, and answers what it wrote. */
async function generate(into) {
  const generated = join(into, 'src', 'generated');
  const document = parse(await readFile(join(root, 'openapi.yaml'), 'utf8'));
  await rm(generated, { recursive: true, force: true });
  await mkdir(generated, { recursive: true });
  await writeFile(join(generated, 'whole.json'), jsonText(document));
  await writeFile(join(generated, 'openapi.json'), jsonText(await servedDocument(into)));
  // orval reads the configuration's paths from `into`, so what it reads is there too.
  if (into !== root)
    for (const path of ['openapi.yaml', join('src', 'send.ts')])
      await copyFile(join(root, path), join(into, path));
  await generateTypes(join(root, 'orval.config.mjs'), into);
  await keepSignedZero(join(generated, 'client.ts'));
  return snapshot(generated);
}

function fail(message, paths = []) {
  console.error(message);
  for (const path of paths) console.error('  src/generated/' + path);
  process.exitCode = 1;
}

const check = process.argv.includes('--check');
const written = await generate(check ? scratch : root).finally(
  () => check && rm(scratch, { recursive: true, force: true }),
);
// orval reports a failure without throwing, so a run that wrote no types or no client failed.
const wroteTypes = [...written.keys()].some((path) => path.startsWith('types/'));
if (!wroteTypes || !written.has('client.ts')) fail('The generator wrote no types or no client.');
else if (check) {
  const committed = await snapshot(join(root, 'src', 'generated'));
  const paths = new Set([...written.keys(), ...committed.keys()]);
  const changed = [...paths].filter((path) => written.get(path) !== committed.get(path)).sort();
  if (changed.length > 0)
    fail('Generated files differ from openapi.yaml; run the generate script and commit:', changed);
}
