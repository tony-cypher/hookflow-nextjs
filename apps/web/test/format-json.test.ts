import { expect, test } from 'vitest';
import { formatJson } from '../lib/format-json';

test('indents JSON like JSON.stringify does', () => {
  const value = { a: [1, { b: 'x: {y}, \\"z\\"' }], empty: {}, none: [], c: null, d: 'é' };
  expect(formatJson(JSON.stringify(value))).toBe(JSON.stringify(value, null, 2));
  expect(formatJson(JSON.stringify(value, null, 4))).toBe(JSON.stringify(value, null, 2));
});

test('keeps numbers exactly as they were sent', () => {
  expect(formatJson('{"amount":1.50,"id":12345678901234567890}')).toBe(
    '{\n  "amount": 1.50,\n  "id": 12345678901234567890\n}',
  );
});

test('returns anything else unchanged', () => {
  for (const text of ['', 'a=1&b=2', '{"cut": "of']) expect(formatJson(text)).toBe(text);
});
