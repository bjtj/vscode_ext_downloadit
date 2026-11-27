import parser from '@typescript-eslint/parser';
export default [
  { ignores: ['out/**', 'node_modules/**', '.vscode-test/**'] },
  { files: ['src/**/*.ts'], languageOptions: { parser },
    rules: { curly: 'error', eqeqeq: 'error', semi: ['error', 'always'] } }
];
