import ts from "typescript";

const withoutParentheses = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ? withoutParentheses(node.expression) : node;

/** A function that has a body, so not an overload, whose implementation may type its parameters otherwise. */
const hasBody = (
  node: ts.Node | undefined,
): node is ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction =>
  node !== undefined &&
  (ts.isArrowFunction(node) || ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && !!node.body));

const isThis = (parameter: ts.ParameterDeclaration) =>
  ts.isIdentifier(parameter.name) && parameter.name.text === "this";

/**
 * The one function declaration of `symbol` with a body. Inside a function body a name can be declared twice with
 * one, and the last runs, so then there is none.
 */
export function onlyBody(symbol: ts.Symbol | undefined) {
  const bodies = (symbol?.declarations ?? []).filter(
    (each): each is ts.FunctionDeclaration => ts.isFunctionDeclaration(each) && !!each.body,
  );
  return bodies.length === 1 ? bodies[0] : undefined;
}

const constHolding = (value: ts.Declaration, declaration: ts.Node) =>
  ts.isVariableDeclaration(value) &&
  (ts.getCombinedNodeFlags(value) & ts.NodeFlags.Const) !== 0 &&
  value.initializer !== undefined &&
  withoutParentheses(value.initializer) === declaration;

/**
 * Whether `callee` can only be `declaration`: the function itself, a function declaration with one body, since the
 * check refuses an assignment to one, or a `const` that holds it. A method or a `let` could hold another function at
 * run time, typed more loosely.
 */
function callsOnly(checker: ts.TypeChecker, callee: ts.Expression, declaration: ts.Node) {
  const target = withoutParentheses(callee);
  if (target === declaration) {
    return true;
  }
  if (!ts.isIdentifier(target)) {
    return false;
  }
  const symbol = checker.getSymbolAtLocation(target);
  const value = symbol?.valueDeclaration;
  if (ts.isFunctionDeclaration(declaration) && value?.kind === ts.SyntaxKind.FunctionDeclaration) {
    return onlyBody(symbol) === declaration;
  }
  return value !== undefined && constHolding(value, declaration);
}

/**
 * Whether `argument` of `call` goes to a parameter of exactly `type` of a function of this file with a body, which
 * the analysis then reads, and so never to a type parameter or a function of the library.
 */
export function sameFileArgument(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
  argument: ts.Expression,
  type: ts.Type,
) {
  const index = call.arguments.indexOf(argument);
  if (call.arguments.slice(0, index).some(ts.isSpreadElement)) {
    return false;
  }
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (!hasBody(declaration) || !callsOnly(checker, call.expression, declaration)) {
    return false;
  }
  const parameter = declaration.parameters.filter(each => !isThis(each))[index];
  return parameter !== undefined && checker.getTypeAtLocation(parameter.name) === type;
}
