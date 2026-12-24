import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

const systemImports = [
  { name: 'node:os', importNames: ['platform', 'type'], message: 'Take a Platform argument.' },
  { name: 'os', importNames: ['platform', 'type'], message: 'Take a Platform argument.' }
]

const processImports = ['node:child_process', 'child_process'].map((name) => ({
  name,
  message: 'Start processes through src/main/process/spawn.ts.'
}))

export default defineConfig(
  {
    ignores: [
      '**/out',
      '**/test-results',
      '**/playwright-report',
      'tests/fixtures/source-map'
    ]
  },
  tseslint.configs.recommended,
  {
    rules: {
      // An underscore prefix marks an argument a callback must accept but does not use.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }]
    }
  },
  {
    files: ['**/*.{js,mjs}'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off'
    }
  },
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules,
      '@typescript-eslint/no-non-null-assertion': 'error',
      // React's types know the <dialog> attribute; the plugin's list does not yet.
      'react/no-unknown-property': ['error', { ignore: ['closedby'] }]
    }
  },
  {
    // Every user-facing string comes from strings/en.ts through t().
    files: ['src/renderer/src/**/*.tsx'],
    rules: {
      'react/jsx-no-literals': [
        'error',
        { noStrings: true, ignoreProps: true, allowedStrings: ['·'] }
      ]
    }
  },
  {
    // one seam per OS concern
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/main/platform.ts', 'src/preload/index.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'platform',
          message: 'Take a Platform argument; main reads it in src/main/platform.ts.'
        },
        {
          object: 'navigator',
          property: 'platform',
          message: 'Use currentPlatform() from src/renderer/src/platform.ts.'
        },
        {
          object: 'navigator',
          property: 'userAgentData',
          message: 'Use currentPlatform() from src/renderer/src/platform.ts.'
        },
        {
          object: 'os',
          property: 'platform',
          message: 'Take a Platform argument; main reads it in src/main/platform.ts.'
        },
        {
          object: 'os',
          property: 'type',
          message: 'Take a Platform argument; main reads it in src/main/platform.ts.'
        }
      ],
      'no-restricted-imports': ['error', { paths: systemImports }]
    }
  },
  {
    // ESLint keeps one block's options per rule, so this block repeats systemImports: in files both
    // blocks match, the os restriction would otherwise be switched off. The os import ban therefore
    // also covers the platform seams; they read process.platform and need no os import.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/main/process/spawn.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [...systemImports, ...processImports] }]
    }
  },
  eslintConfigPrettier
)
