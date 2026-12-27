import ts from "typescript";

import { onlyBody } from "./same-file-call.js";

type Written = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

const elsewhereMessage =
  "The default export is a function written in this file: a function declaration, a function or arrow expression, " +
  "or a `const` that holds one, so that the function that runs is the one checked";
const contextMessage =
  "The default export's second parameter is typed `Context`, so that its `tools` are used only by naming a tool";

const rest = ({ valueDeclaration }: ts.Symbol) =>
  valueDeclaration !== undefined && ts.isParameter(valueDeclaration) && valueDeclaration.dotDotDotToken !== undefined;

type Wrapper = ts.ParenthesizedExpression | ts.AssertionExpression | ts.SatisfiesExpression | ts.NonNullExpression;

const isWrapper = (node: ts.Node): node is Wrapper =>
  ts.isParenthesizedExpression(node) ||
  ts.isAssertionExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isNonNullExpression(node);

const isWritten = (node: ts.Node): node is Written =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node);

/**
 * What `symbol` holds, when it is a function declaration of `file` with one body, that body rather than an overload,
 * since the check refuses an assignment to one, or a `const` of `file`, its initializer. A `let`, an import, a
 * function declared twice or anything else could be another at run time.
 */
function held(file: ts.SourceFile, symbol: ts.Symbol | undefined, seen: Set<ts.Node>) {
  const declaration = symbol?.valueDeclaration;
  if (declaration?.getSourceFile() !== file || seen.has(declaration)) return undefined;
  seen.add(declaration);
  if (ts.isFunctionDeclaration(declaration)) return onlyBody(symbol);
  const constant = ts.isVariableDeclaration(declaration) && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const;
  return constant ? declaration.initializer : undefined;
}

/** The function `from` can only be, through wrappers and names, when it is one written in `file`. */
function written(checker: ts.TypeChecker, file: ts.SourceFile, from: ts.Node | undefined, seen: Set<ts.Node>) {
  let node = from;
  // A loop, since a name can stand for another any number of times over.
  while (node && !isWritten(node)) {
    if (isWrapper(node)) node = node.expression;
    else node = ts.isIdentifier(node) ? held(file, checker.getSymbolAtLocation(node), seen) : undefined;
  }
  return node;
}

/** The function `exported`, the default export of `file`, runs as, however the export is written. */
function implementation(checker: ts.TypeChecker, file: ts.SourceFile, exported: ts.Symbol) {
  const [declaration] = exported.declarations ?? [];
  const seen = new Set<ts.Node>();
  if (declaration && ts.isExportAssignment(declaration)) return written(checker, file, declaration.expression, seen);
  const local = declaration && ts.isExportSpecifier(declaration);
  const symbol = local ? checker.getExportSpecifierLocalTargetSymbol(declaration) : exported;
  return written(checker, file, held(file, symbol, seen), seen);
}

/** Whether `signature` types a second parameter, when it has one, exactly as `context`, and neither of its first two is a rest. */
function typed(checker: ts.TypeChecker, signature: ts.Signature, context: ts.Type) {
  const [first, second] = signature.getParameters();
  if ((first && rest(first)) || (second && rest(second))) return false;
  return second === undefined || checker.getTypeOfSymbol(second) === context;
}

/**
 * What keeps the default export of `file` from carrying the tools type into its body, if anything. It must be one
 * function written in this file, since the runtime calls the implementation, whose parameters can be typed otherwise
 * than the export's type says, and both that function and every call signature of the export's type must type a
 * second parameter exactly as `context`. Otherwise, as with `any` or `{ tools: any }`, nothing in its body carries the
 * tools type, so no use of them could be read; a rest parameter in either place hides it too.
 */
export function exportProblem(checker: ts.TypeChecker, file: ts.SourceFile, context: ts.Type) {
  const module = checker.getSymbolAtLocation(file);
  const exported = module && checker.getExportsOfModule(module).find(({ name }) => name === "default");
  if (!exported) return undefined;
  const runs = implementation(checker, file, exported);
  const own = runs && checker.getSignatureFromDeclaration(runs);
  if (!own) return elsewhereMessage;
  const signatures = [own, ...checker.getTypeOfSymbol(exported).getCallSignatures()];
  return signatures.every(signature => typed(checker, signature, context)) ? undefined : contextMessage;
}
