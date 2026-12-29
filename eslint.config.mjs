import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import stylistic from '@stylistic/eslint-plugin';
import importPlugin from 'eslint-plugin-import-x';
import prettier from 'eslint-plugin-prettier';
import tseslint from 'typescript-eslint';

import quasit from './build/eslint/index.mjs';

// The packages held to the code standard that AGENTS.md states. Add a package here once it meets it.
const standardPackages = [
  'driver-typescript',
  'driver-inference',
  'connections',
  'driver-http',
  'driver-mcp',
  'catalog',
  'store-postgres',
  'client',
  'api',
  'core',
  'server',
  'web',
];

// `[a, b] = [x, y]`, written to save a line. A selector cannot compare two lengths, so it lists each length. No swap
// is written anywhere, so a swap is refused too.
const packedAssignment = Array.from({ length: 16 }, (_, index) => index + 1)
  .flatMap((length) => [
    `VariableDeclarator[id.type="ArrayPattern"][id.elements.length=${length}][init.type="ArrayExpression"][init.elements.length=${length}]`,
    `AssignmentExpression[left.type="ArrayPattern"][left.elements.length=${length}][right.type="ArrayExpression"][right.elements.length=${length}]`,
  ])
  .join(', ');

export default defineConfig(
  globalIgnores([
    '**/dist/',
    '**/coverage/',
    '.pnpm-store/',
    '.checkpoint/',
    '.reviews/',
    '.claude/',
    'workspaces/',
    // The example tasks import types that `quasit check` generates, so the check type-checks them.
    'examples/**/*.ts',
    // Generated from the API document by packages/api's generate script; the document is what is reviewed.
    'packages/api/src/generated/',
    // What its check generates to compare, and the copy its test runs the script in; both are removed afterwards.
    'packages/api/.generate-check*/',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@stylistic': stylistic, 'import-x': importPlugin, prettier },
    rules: {
      'prettier/prettier': 'error',
      '@stylistic/quote-props': ['error', 'as-needed'],
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
          'newlines-between': 'always',
          pathGroups: [{ pattern: '@quasit/**', group: 'internal', position: 'after' }],
          pathGroupsExcludedImportTypes: ['builtin'],
        },
      ],
    },
  },
  {
    files: ['packages/*/src/**/*.ts', 'packages/*/src/**/*.tsx'],
    plugins: { quasit },
    rules: {
      'max-lines': ['error', { max: 100, skipBlankLines: true }],
      'quasit/no-deep-inline-props': 'error',
      'quasit/no-large-inline-construct-instantiation': 'error',
      'quasit/no-single-use-constants-module': 'error',
    },
  },
  {
    files: standardPackages.map((name) => `packages/${name}/src/**/*.{ts,tsx}`),
    rules: {
      'max-lines': ['error', { max: 250, skipBlankLines: true }],
      'max-lines-per-function': ['error', { max: 40, skipBlankLines: true, skipComments: true }],
      'max-depth': ['error', 3],
      'max-params': ['error', 4],
      complexity: ['error', 10],
    },
  },
  {
    // Before the entry point block, which keeps its own `no-restricted-syntax` for `src/index.ts`.
    files: standardPackages.flatMap((name) => [
      `packages/${name}/src/**`,
      `packages/${name}/test/**`,
    ]),
    rules: {
      curly: ['error', 'all'],
      'no-restricted-syntax': [
        'error',
        { selector: packedAssignment, message: 'Write one assignment per line.' },
      ],
    },
  },
  {
    // shadcn/ui components are copied in as the project ships them, so they keep its size, shape and idioms.
    files: ['packages/web/src/components/ui/**'],
    rules: {
      'max-lines': 'off',
      'quasit/no-deep-inline-props': 'off',
      'quasit/no-large-inline-construct-instantiation': 'off',
      'quasit/no-single-use-constants-module': 'off',
      '@typescript-eslint/consistent-type-definitions': 'off',
      '@typescript-eslint/no-confusing-void-expression': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      'max-lines-per-function': 'off',
      'max-depth': 'off',
      'max-params': 'off',
      complexity: 'off',
      curly: 'off',
      'no-restricted-syntax': 'off',
    },
  },
  {
    files: ['packages/*/src/index.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'Program > :not(ExportNamedDeclaration), Program > ExportNamedDeclaration[declaration!=null], Program > ExportNamedDeclaration[source=null][specifiers.length>0]',
          message: 'Keep package entry points to explicit named re-exports.',
        },
      ],
    },
  },
);
