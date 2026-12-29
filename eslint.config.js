import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';

// Rules from docs/contract.md and docs/security.md, enforced instead of only written down.
const RESTRICTED = [
  {
    selector: 'AssignmentExpression > MemberExpression.left[property.name=/^(innerHTML|outerHTML)$/]',
    message: 'contract.md: network text goes in as text, never HTML. Use textContent / DOM calls.',
  },
  {
    selector: "CallExpression[callee.property.name='insertAdjacentHTML'], CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]",
    message: 'contract.md: network text goes in as text, never HTML. Use textContent / DOM calls.',
  },
  {
    selector: "CallExpression[callee.object.name='window'][callee.property.name='open'][arguments.length<3]",
    message: "security.md §7: open links with window.open(url, '_blank', 'noopener,noreferrer').",
  },
  {
    selector: "CallExpression[callee.object.name='console'] MemberExpression[object.object.name='process'][object.property.name='env']",
    message: 'security.md §4: keys and tokens never go into logs. Do not log process.env values.',
  },
  {
    selector: 'Literal[value=/format=(full|raw)/], TemplateElement[value.raw=/format=(full|raw)/]',
    message: 'security.md §6: Gmail is read with format=metadata only; the body is never fetched.',
  },
];

export default ts.config(
  { ignores: ['**/dist/', '**/node_modules/', '**/test-results/', '**/playwright-report/', 'docs/screenshots/', '**/.venv/', '.claude/', '**/.pio/', '**/.webview/'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-restricted-syntax': ['error', ...RESTRICTED],
    },
  },
  {
    // security.md §10f: every model call goes through cloud-gate.ts, which refuses the owner's data to a cloud.
    files: ['brain/src/**/*.ts'],
    ignores: ['brain/src/cloud-gate.ts', 'brain/src/llm.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['./llm', '**/llm', './llm.js', '**/llm.js', './llm.ts', '**/llm.ts'],
              importNames: ['chat'],
              message: "security.md §10f: call models through cloud-gate.ts gate(), with 'private' unless the data is public.",
            },
          ],
        },
      ],
      // no-restricted-imports does not see import(): the brain has no dynamic import, so none may hide the chat client (review L3)
      'no-restricted-syntax': [
        'error',
        ...RESTRICTED,
        { selector: 'ImportExpression', message: 'security.md §10f: no dynamic import() in the brain; import statically so the cloud-gate barrier sees it.' },
      ],
    },
  },
  {
    // Tests build DOM fixtures from HTML strings.
    files: ['**/tests/**'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    // Legacy JS from the design template: keep it as delivered, lint only for real mistakes.
    files: ['dashboard/src/*.js'],
    rules: {
      'no-empty': 'off',
      // its innerHTML holds only the template's own markup and numbers; a value spliced into HTML could be network text
      'no-restricted-syntax': [
        'error',
        {
          selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/] > TemplateLiteral.right[expressions.length>0]',
          message: 'contract.md: network text goes in as text, never HTML. Build the element with DOM calls and textContent.',
        },
      ],
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      '@typescript-eslint/no-unused-expressions': 'off', // the template uses `cond && fn()`
      'no-useless-escape': 'off',
    },
  },
);
