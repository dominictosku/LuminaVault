import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import angular from 'angular-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'src-tauri/**', 'src/app/core/models/api.generated.ts', '.angular/**', 'coverage/**', 'playwright-report/**', 'test-results/**'] },
  { files: ['src/**/*.ts'], extends: [eslint.configs.recommended, ...tseslint.configs.recommended, ...angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    rules: {
      // Existing DTO adapters deliberately accept unknown server payload shapes.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@angular-eslint/prefer-inject': 'off',
      '@angular-eslint/prefer-standalone': 'error',
    },
  },
  { files: ['src/**/*.html'], extends: [...angular.configs.templateRecommended], rules: { '@angular-eslint/template/eqeqeq': ['error', { allowNullOrUndefined: true }] } },
);
