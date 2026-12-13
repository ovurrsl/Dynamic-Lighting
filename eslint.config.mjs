import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      '.next/**',
      'out/**',
      '.firebase/**',
      'extension/dist/**',
      'playwright-report/**',
      'test-results/**',
      'node_modules/**',
      'coverage/**',
      '.heroui-docs/**',
      '.claude/**',
      '.agents/**',
      '.cursor/**',
      '.grok/**',
      'agents/**',
      'extension/src/webcodecs.d.ts'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['scripts/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        structuredClone: 'readonly'
      }
    }
  },
  {
    files: ['lib/engine/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'chrome',
        'navigator',
        'localStorage',
        'AudioContext',
        'OffscreenCanvas',
        'HTMLVideoElement',
        'HTMLCanvasElement',
        'fetch'
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            'react',
            'react-dom',
            'next',
            '#lib/browser-capture',
            '#lib/web-serial',
            '#lib/audio-capture',
            '#lib/capture-gpu',
            '#lib/firmware-flasher'
          ],
          patterns: [
            'react/*',
            'react-dom/*',
            'next/*',
            '#components/*'
          ]
        }
      ]
    }
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_'
      }]
    }
  }
)
