import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
	{ ignores: ['dist/**', 'node_modules/**', '.scratch/**', 'editor/scripts/**'] },
	js.configs.recommended,
	...tseslint.configs.recommended,
	{
		files: ['editor/src/**/*.ts'],
		rules: {
			'@typescript-eslint/no-explicit-any': 'error',
			'@typescript-eslint/consistent-type-imports': 'error',
			'@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
			eqeqeq: ['error', 'always', { null: 'ignore' }],
			// 區網 HTTP 連線沒有 crypto.randomUUID；唯一允許的呼叫在 project-store-browser.ts 的 randomKey 內並已檢查存在性
			'no-restricted-properties': [
				'error',
				{
					object: 'crypto',
					property: 'randomUUID',
					message: '請改用 project-store-browser.ts 的 randomKey()，區網 HTTP 下 randomUUID 不存在。',
				},
			],
			'no-restricted-syntax': [
				'error',
				{
					selector: 'TSImportType',
					message: '請改用頂層 import type，勿使用行內 import(...) 型別語法。',
				},
			],
		},
	},
	{
		files: ['editor/src/**/*.ts'],
		ignores: ['editor/src/elements/staff-builder.ts'],
		rules: {
			'@typescript-eslint/no-restricted-imports': [
				'error',
				{
					patterns: [
						{
							group: ['abcjs/src/*', 'abcjs/src/**'],
							message: 'abcjs 內部模組只能由 elements/staff-builder.ts 引用（見 ADR-0006）。',
						},
						{
							group: ['**/staff-builder'],
							allowTypeImports: true,
							message: 'staff-builder 會帶入 abcjs，請以 import() 動態載入。',
						},
					],
				},
			],
		},
	},
	{
		files: ['editor/src/abc.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					paths: [
						{
							name: 'abcjs',
							message: 'abc.ts 禁止靜態匯入 abcjs，請改於 main.ts 或 abc-import.ts 動態載入。',
						},
					],
				},
			],
		},
	},
);
