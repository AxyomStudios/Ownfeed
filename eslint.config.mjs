import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'node_modules/'] },
  js.configs.recommended,
  {
    files: ['extension/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        OWNFEED_DEFAULTS: 'readonly', // defaults.js, loaded before content.js and popup.js
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
  {
    // Declares the shared defaults; used by the other scripts.
    files: ['extension/defaults.js'],
    languageOptions: { globals: { OWNFEED_DEFAULTS: 'off' } },
    rules: { 'no-unused-vars': 'off' },
  },
  {
    files: ['*.mjs', 'tools/**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
];
