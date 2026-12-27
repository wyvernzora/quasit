import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import stylistic from '@stylistic/eslint-plugin';
import importPlugin from 'eslint-plugin-import-x';
import prettier from 'eslint-plugin-prettier';
import tseslint from 'typescript-eslint';

import quasit from './build/eslint/index.mjs';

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
