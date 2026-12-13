// @ts-check
import js from '@eslint/js'
import pluginQuery from '@tanstack/eslint-plugin-query'
import pluginRouter from '@tanstack/eslint-plugin-router'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'data/**',
      'ui-artifacts/**',
      '.tanstack/**',
      'src/routeTree.gen.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginQuery.configs['flat/recommended'],
  ...pluginRouter.configs['flat/react-recommended'],
  // Disables stylistic rules that conflict with Prettier; Prettier owns formatting.
  prettier,
  {
    languageOptions: {
      globals: {...globals.browser, ...globals.node},
    },
    rules: {
      // Non-null assertions are reserved for bounds-checked binary/protocol
      // indexing (see docs/CONVENTIONS.md). Prefer explicit checks elsewhere.
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
)
