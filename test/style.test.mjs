import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Linter } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { test, expect } from 'vitest';

import config from '../eslint.config.mjs';

function lint(code, file = 'example.ts', cwd = import.meta.dirname, programs) {
  const linter = new Linter({ cwd });
  const rules = config.filter(
    (item) => item.plugins?.quasit || item.rules?.['no-restricted-syntax'],
  );
  const messages = linter.verify(
    code,
    [
      ...rules,
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser, parserOptions: { programs } },
      },
    ],
    { filename: join(cwd, 'packages/example/src', file) },
  );
  return messages.map((message) => message.ruleId ?? message.message);
}

test('entry points contain explicit re-exports', () => {
  expect(lint('export { connect } from "./connect.js";', 'index.ts')).toEqual([]);
  expect(lint('export * from "./connect.js"; export const x = 1;', 'index.ts')).toEqual([
    'no-restricted-syntax',
    'no-restricted-syntax',
  ]);
});

test('module limits count nonblank lines and constructor limits count the full expression', () => {
  expect(lint('work();\n\n'.repeat(250))).toEqual([]);
  expect(lint('work();\n'.repeat(251))).toEqual(['max-lines']);
  const construct = (lines) => 'new Worker(\n' + 'input,\n'.repeat(lines - 2) + ');';
  expect(lint(construct(30))).toEqual([]);
  expect(lint(construct(31))).toEqual(['quasit/no-large-inline-construct-instantiation']);
});

test('object depth follows arrays and spreads and resets at function boundaries', () => {
  expect(lint('const x = {a: [{b: {...build()}}]};')).toEqual([]);
  expect(lint('const x = {a: [{b: {...{c: 1}}}]};')).toEqual(['quasit/no-deep-inline-props']);
});

test('shared constants need two distinct consumers per value', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'quasit-style-'));
  try {
    const code = 'export const shared = 1, local = 2;';
    const files = {
      'constants.ts': code,
      'a.ts': 'import { shared as alias, local, local as again } from "./constants.js";',
      'b.ts': 'import { shared } from "./constants.js";',
    };
    const paths = Object.entries(files).map(([file, source]) => {
      const path = join(cwd, 'packages/example/src', file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
      return path;
    });
    const program = ts.createProgram(paths, {
      module: ts.ModuleKind.NodeNext,
      noLib: true,
      types: [],
    });
    expect(lint(code, 'constants.ts', cwd, [program])).toEqual([
      'quasit/no-single-use-constants-module',
    ]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
