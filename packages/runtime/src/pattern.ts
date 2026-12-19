import { RegExpParser, type AST } from "@eslint-community/regexpp";

const maxSourceLength = 256;
const maxExpandedLength = 256;
// A failed match can retry this suffix at every position in a long input.
const maxSuffixAfterPlus = 32;

function singleCharacter(atom: AST.Element) {
  if (atom.type === "Character") return true;
  if (atom.type !== "CharacterClass" || atom.negate || !atom.elements.length) return false;
  return atom.elements.every(part => part.type === "Character" || part.type === "CharacterClassRange");
}

/**
 * Check the syntax tree before Ajv compiles the original pattern in Unicode mode.
 * Anchoring fixes the start position. Only one run can vary in length, so even
 * backtracking over every possible end of that run checks a bounded suffix each time.
 */
export function supportsPattern(source: unknown): boolean {
  if (typeof source !== "string" || source.length > maxSourceLength) return false;
  let pattern: AST.Pattern;
  try {
    pattern = new RegExpParser().parsePattern(source, 0, source.length, { unicode: true });
  } catch {
    return false;
  }

  const [branch] = pattern.alternatives;
  if (!branch || pattern.alternatives.length !== 1) return false;
  const { elements } = branch;
  if (elements[0]?.raw !== "^" || elements.at(-1)?.raw !== "$") return false;

  let variableRuns = 0;
  let width = 0;
  let plusEnd: number | undefined;
  for (const element of elements.slice(1, -1)) {
    const atom = element.type === "Quantifier" ? element.element : element;
    if (!singleCharacter(atom)) return false;
    if (element.type !== "Quantifier") {
      width++;
      continue;
    }
    if (!element.greedy) return false;
    const suffix = element.raw.slice(atom.raw.length);
    if (suffix === "+") {
      width++;
      plusEnd = width;
    } else if (suffix.startsWith("{") && Number.isFinite(element.max)) width += element.max;
    else return false;
    if (element.min !== element.max) variableRuns++;
  }
  if (plusEnd !== undefined && width - plusEnd > maxSuffixAfterPlus) return false;
  return variableRuns <= 1 && width <= maxExpandedLength;
}
