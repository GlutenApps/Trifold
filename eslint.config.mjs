import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/** Modules no renderer code may import (CLAUDE.md, repo layout); the phone page's rule repeats them. */
const rendererBannedModules = [
  {
    name: 'electron',
    message: 'The renderer talks to main only through window.trifold.',
  },
  { name: 'fs', message: 'No file access in the renderer; go through window.trifold.' },
  {
    name: 'node:fs',
    message: 'No file access in the renderer; go through window.trifold.',
  },
  { name: 'fs/promises', message: 'No file access in the renderer.' },
  { name: 'node:fs/promises', message: 'No file access in the renderer.' },
  { name: 'better-sqlite3', message: 'SQLite lives in the main process only.' },
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/coverage/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'resources/**',
      'fixtures/local/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts,mjs}'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
  {
    // The renderer never touches Electron, the file system or SQLite directly (CLAUDE.md, repo layout).
    files: [
      'apps/desktop/src/renderer/**/*.{ts,tsx}',
      'apps/desktop/src/web/**/*.{ts,tsx}',
      'apps/desktop/src/playerUi/**/*.{ts,tsx}',
    ],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-imports': [
        'error',
        {
          paths: rendererBannedModules,
        },
      ],
    },
  },
  {
    // The phone page is served to browsers, where there is no window.trifold and no console
    // store: it and what it shares with the player console (playerUi/) take nothing from the
    // console's stores or feature folders. Pure rules come from @trifold/rules, shared views
    // live in playerUi/, and the console imports them from there.
    files: ['apps/desktop/src/web/**/*.{ts,tsx}', 'apps/desktop/src/playerUi/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: rendererBannedModules,
          patterns: [
            {
              group: ['**/renderer/stores', '**/renderer/stores/**'],
              message: 'The phone page has no console stores; pass what is needed as props.',
            },
            {
              group: ['**/renderer/features', '**/renderer/features/**'],
              message:
                'The phone page takes no console feature code; share it from playerUi/ or @trifold/rules.',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'trifold',
          message: 'There is no window.trifold in a browser; the host passes in what it reads.',
        },
      ],
    },
  },
  prettier,
);
