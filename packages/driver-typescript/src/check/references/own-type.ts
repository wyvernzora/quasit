import ts from "typescript";

const kind = ts.SyntaxKind;

/**
 * The kinds of expression whose type is their own, never the type of the tools or of the context that the analysis
 * knows them by, each with why. Their children are still read.
 */
const ownKinds = [
  // A number, a bigint, a string or a regular expression.
  kind.NumericLiteral,
  kind.BigIntLiteral,
  kind.StringLiteral,
  kind.NoSubstitutionTemplateLiteral,
  kind.TemplateExpression,
  kind.RegularExpressionLiteral,
  // A boolean or null.
  kind.TrueKeyword,
  kind.FalseKeyword,
  kind.NullKeyword,
  // An array or a tuple, and a fresh object type, that each literal writes for itself.
  kind.ArrayLiteralExpression,
  kind.ObjectLiteralExpression,
  // The function or the class it defines.
  kind.FunctionExpression,
  kind.ArrowFunction,
  kind.ClassExpression,
  // `+`, `-`, `~`, `++` and `--` give a number or a bigint, `!` a boolean.
  kind.PrefixUnaryExpression,
  kind.PostfixUnaryExpression,
  // A string, undefined and a boolean.
  kind.TypeOfExpression,
  kind.VoidExpression,
  kind.DeleteExpression,
];
const ownKindSet = new Set<ts.SyntaxKind>(ownKinds);

/**
 * Binary operators that give a number, a bigint, a string or a boolean, or `any` when TypeScript cannot tell, and never
 * an operand's own type: arithmetic, bitwise and shift operators, with their compound assignments, and comparisons.
 */
const valuedKinds = [
  kind.PlusToken,
  kind.MinusToken,
  kind.AsteriskToken,
  kind.AsteriskAsteriskToken,
  kind.SlashToken,
  kind.PercentToken,
  kind.LessThanLessThanToken,
  kind.GreaterThanGreaterThanToken,
  kind.GreaterThanGreaterThanGreaterThanToken,
  kind.AmpersandToken,
  kind.BarToken,
  kind.CaretToken,
  kind.PlusEqualsToken,
  kind.MinusEqualsToken,
  kind.AsteriskEqualsToken,
  kind.AsteriskAsteriskEqualsToken,
  kind.SlashEqualsToken,
  kind.PercentEqualsToken,
  kind.LessThanLessThanEqualsToken,
  kind.GreaterThanGreaterThanEqualsToken,
  kind.GreaterThanGreaterThanGreaterThanEqualsToken,
  kind.AmpersandEqualsToken,
  kind.BarEqualsToken,
  kind.CaretEqualsToken,
  kind.LessThanToken,
  kind.GreaterThanToken,
  kind.LessThanEqualsToken,
  kind.GreaterThanEqualsToken,
  kind.EqualsEqualsToken,
  kind.ExclamationEqualsToken,
  kind.EqualsEqualsEqualsToken,
  kind.ExclamationEqualsEqualsToken,
  kind.InstanceOfKeyword,
  kind.InKeyword,
];
const valuedKindSet = new Set<ts.SyntaxKind>(valuedKinds);

/**
 * Whether the kind of `node` alone shows that its type is not one the analysis looks for, so the checker is not asked:
 * computing the type of each part of a long or deep expression can cost far more than checking the whole file.
 */
export const ownType = (node: ts.Node) =>
  ownKindSet.has(node.kind) || (ts.isBinaryExpression(node) && valuedKindSet.has(node.operatorToken.kind));
