import ts from "typescript";

/** What the language itself spells, as `}` and `return`. A compiler quotes these and what the author wrote alike. */
const spellings = new Set(
  Array.from({ length: ts.SyntaxKind.LastToken + 1 }, (_, kind: ts.SyntaxKind) => ts.tokenToString(kind)),
);

/** How the messages begin that give names or an expression of the author without quotes, which `'` does not end. */
const unquoted = /(^Module(?= [^'])|the following (?:properties|members|identifiers)|This shift is identical to) .*/s;

/** A message of the compiler with nothing of what the author wrote in it. */
export function withoutExcerpts(message: string) {
  const text = message.replace(/^(Invalid regular expression: )\/.*\//s, "$1/…/").replace(unquoted, "$1 '…'");
  // A quoted name can hold quotes itself, so all from the first to the last is one piece.
  return text.replace(/'(.*)'/s, (piece, quoted: string) => (spellings.has(quoted) ? piece : "'…'"));
}
