// Writes what is generated from openapi.yaml into src/generated. With --check it fails instead
// when what it writes differs from what was there, so a stale or hand-edited file is caught.
import console from 'node:console';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

import { parse } from 'yaml';

const root = join(import.meta.dirname, '..');
const generated = join(root, 'src', 'generated');

/** Every file under `generated` by its path, with its text. */
async function snapshot() {
  const files = new Map();
  const names = await readdir(generated, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of names)
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files.set(path, await readFile(path, 'utf8'));
    }
  return files;
}

async function generate() {
  const document = parse(await readFile(join(root, 'openapi.yaml'), 'utf8'));
  await mkdir(generated, { recursive: true });
  await writeFile(join(generated, 'openapi.json'), JSON.stringify(document, null, 2) + '\n');
}

const before = await snapshot();
await generate();
if (process.argv.includes('--check')) {
  const after = await snapshot();
  const paths = new Set([...before.keys(), ...after.keys()]);
  const changed = [...paths].filter((path) => before.get(path) !== after.get(path)).sort();
  if (changed.length > 0) {
    console.error('Generated files differ from openapi.yaml; run the generate script and commit:');
    for (const path of changed) console.error('  ' + path);
    process.exitCode = 1;
  }
}
