/** The kinds of token the code view colours: keywords, strings, comments, numbers, keys and plain text. */
export type TokenKind = "keyword" | "string" | "comment" | "number" | "key" | "text";

export interface Token {
  readonly text: string;
  readonly kind: TokenKind;
}

/**
 * The design's colouring of a line of a task's implementation, each pattern's groups in order: TypeScript's comments,
 * strings, numbers and keywords, and in a prompt's Markdown the `{{…}}` placeholders and a list item's leading word.
 */
const typescript: readonly [RegExp, readonly TokenKind[]] = [
  /(\/\/.*)|("(?:[^"\\]|\\.)*"|`[^`]*`)|(\b\d+\b)|\b(import|from|export|default|async|await|const|let|for|of|if|return|true|false|null)\b/g,
  ["comment", "string", "number", "keyword"],
];
const markdown: readonly [RegExp, readonly TokenKind[]] = [/(\{\{[^}]*\}\})|^(- \w+(?=:))/g, ["key", "keyword"]];

/** A line of a file cut into tokens to colour: TypeScript for a `.ts` file, Markdown for any other. */
export function paint(line: string, path: string): Token[] {
  const [pattern, kinds] = path.endsWith(".ts") ? typescript : markdown;
  const tokens: Token[] = [];
  let at = 0;
  for (const match of line.matchAll(new RegExp(pattern))) {
    if (match.index > at) {
      tokens.push({ text: line.slice(at, match.index), kind: "text" });
    }
    const group = match.slice(1).findIndex(Boolean);
    tokens.push({ text: match[0], kind: kinds[group] ?? "text" });
    at = match.index + match[0].length;
  }
  if (at < line.length) {
    tokens.push({ text: line.slice(at), kind: "text" });
  }
  return tokens;
}
