const TOKEN = /"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g;

/**
 * Indents JSON for reading. Going through JSON.parse would change the content: 1.50 would become
 * 1.5, and long IDs would lose digits. Text that isn't JSON is returned as it is.
 */
export function formatJson(text: string): string {
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  let result = '';
  let depth = 0;
  let previous = '';
  const newLine = () => `\n${'  '.repeat(depth)}`;
  for (const [token] of text.matchAll(TOKEN)) {
    const isClosing = token === '}' || token === ']';
    if (isClosing) depth--;
    const afterOpening = previous === '{' || previous === '[';
    if (isClosing ? !afterOpening : afterOpening || previous === ',') result += newLine();
    if (token === '{' || token === '[') depth++;
    result += token === ':' ? ': ' : token;
    previous = token;
  }
  return result;
}
