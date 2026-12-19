import { isDeepStrictEqual, types } from "node:util";

import { RegExpParser, visitRegExpAST, type AST } from "@eslint-community/regexpp";

import { object } from "./json.js";

// Zod 3 counts UTF-16 code units. Ajv counts code points and compiles patterns
// with /u. Accept legacy regexes only if both parses agree and no atom can
// consume part of a surrogate pair. Keep identifier patterns such as ^item-\d+$.
function compatible(regex: RegExp, needsSingleUnits: boolean) {
  if (regex.flags === "u" && !needsSingleUnits) return true;
  if (regex.flags !== "" && regex.flags !== "u") return false;
  const parser = new RegExpParser();
  const { source } = regex;
  const pattern = parser.parsePattern(source, 0, source.length, { unicode: true });
  if (!regex.unicode && !isDeepStrictEqual(pattern, parser.parsePattern(source))) return false;
  if (!usesSingleUnits(pattern)) return false;
  return (
    !needsSingleUnits ||
    pattern.alternatives.every(({ elements }) => elements[0]?.raw === "^" && elements.at(-1)?.raw === "$")
  );
}

function usesSingleUnits(pattern: AST.Pattern) {
  let safe = true;
  visitRegExpAST(pattern, {
    onCharacterEnter({ value }) {
      if (value > 0xffff || (value >= 0xd800 && value <= 0xdfff)) safe = false;
    },
    onCharacterClassEnter(node) {
      if (node.negate) safe = false;
    },
    onCharacterClassRangeEnter({ min, max }) {
      if (min.value <= 0xdfff && max.value >= 0xd800) safe = false;
    },
    onCharacterSetEnter(node) {
      if (node.kind === "any" || node.kind === "property" || node.negate) safe = false;
    },
  });
  return safe;
}

export function supportedStringChecks(checks: unknown[]) {
  let regex: RegExp | undefined;
  let needsSingleUnits = false;
  for (const check of checks) {
    if (!object(check)) return false;
    if (check.kind === "regex") {
      if (!types.isRegExp(check.regex)) return false;
      regex = check.regex;
    } else if (typeof check.value === "number" && check.value > (check.kind === "min" ? 1 : 0)) {
      needsSingleUnits = true;
    }
  }
  try {
    return regex ? compatible(regex, needsSingleUnits) : !needsSingleUnits;
  } catch {
    return false;
  }
}
