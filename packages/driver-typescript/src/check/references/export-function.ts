import ts from "typescript";

import { onlyBody } from "./same-file-call.js";

type WrittenFunction = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

const notWrittenHereMessage =
  "The default export is a function written in this file: a function declaration, a function or arrow expression, " +
  "or a `const` that holds one, so that the function that runs is the one checked";
const contextMessage =
  "The default export's second parameter is typed `Context`, so that its `tools` are used only by naming a tool";

const isRestParameter = ({ valueDeclaration }: ts.Symbol) =>
  valueDeclaration !== undefined && ts.isParameter(valueDeclaration) && valueDeclaration.dotDotDotToken !== undefined;

type Wrapper = ts.ParenthesizedExpression | ts.AssertionExpression | ts.SatisfiesExpression | ts.NonNullExpression;

const isWrapper = (node: ts.Node): node is Wrapper =>
  ts.isParenthesizedExpression(node) ||
  ts.isAssertionExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isNonNullExpression(node);

const isWrittenFunction = (node: ts.Node): node is WrittenFunction =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node);

/**
 * What `symbol` holds, when it is a function declaration of `file` with one body, that body rather than an overload,
 * since the check refuses an assignment to one, or a `const` of `file`, its initializer. A `let`, an import, a
 * function declared twice or anything else could be another at run time.
 */
function heldValue(file: ts.SourceFile, symbol: ts.Symbol | undefined, visited: Set<ts.Node>) {
  const declaration = symbol?.valueDeclaration;
  if (declaration?.getSourceFile() !== file || visited.has(declaration)) {
    return undefined;
  }
  visited.add(declaration);
  if (ts.isFunctionDeclaration(declaration)) {
    return onlyBody(symbol);
  }
  const constant = ts.isVariableDeclaration(declaration) && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const;
  return constant ? declaration.initializer : undefined;
}

/** The function `from` can only be, through wrappers and names, when it is one written in `file`. */
function writtenFunction(
  checker: ts.TypeChecker,
  file: ts.SourceFile,
  from: ts.Node | undefined,
  visited: Set<ts.Node>,
) {
  let node = from;
  // A loop, since a name can stand for another any number of times over.
  while (node && !isWrittenFunction(node)) {
    if (isWrapper(node)) {
      node = node.expression;
    } else {
      node = ts.isIdentifier(node) ? heldValue(file, checker.getSymbolAtLocation(node), visited) : undefined;
    }
  }
  return node;
}

/** The function `exported`, the default export of `file`, runs as, however the export is written. */
function exportedFunction(checker: ts.TypeChecker, file: ts.SourceFile, exported: ts.Symbol) {
  const [declaration] = exported.declarations ?? [];
  const visited = new Set<ts.Node>();
  if (declaration && ts.isExportAssignment(declaration)) {
    return writtenFunction(checker, file, declaration.expression, visited);
  }
  const local = declaration && ts.isExportSpecifier(declaration);
  const symbol = local ? checker.getExportSpecifierLocalTargetSymbol(declaration) : exported;
  return writtenFunction(checker, file, heldValue(file, symbol, visited), visited);
}

/** Whether `signature` types a second parameter, when it has one, exactly as `context`, and neither of its first two is a rest. */
function typesContext(checker: ts.TypeChecker, signature: ts.Signature, context: ts.Type) {
  const [first, second] = signature.getParameters();
  if ((first && isRestParameter(first)) || (second && isRestParameter(second))) {
    return false;
  }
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
  if (!exported) {
    return undefined;
  }
  const runs = exportedFunction(checker, file, exported);
  const signature = runs && checker.getSignatureFromDeclaration(runs);
  if (!signature) {
    return notWrittenHereMessage;
  }
  const signatures = [signature, ...checker.getTypeOfSymbol(exported).getCallSignatures()];
  return signatures.every(each => typesContext(checker, each, context)) ? undefined : contextMessage;
}
