import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      '.next/**',
      'extension/dist/**',
      'node_modules/**',
      'coverage/**',
      '.heroui-docs/**',
      '.claude/**',
      '.agents/**',
      '.cursor/**',
      'extension/src/webcodecs.d.ts'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_'
      }]
    }
  }
)
