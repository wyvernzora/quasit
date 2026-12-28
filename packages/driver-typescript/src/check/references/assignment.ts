import ts from "typescript";

const isWrapper = (node: ts.Node) =>
  ts.isParenthesizedExpression(node) ||
  ts.isAssertionExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isExpressionWithTypeArguments(node) ||
  ts.isNonNullExpression(node);

const isAssignment = (kind: ts.SyntaxKind) =>
  kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

/** What holds `node` as a place a destructuring assignment writes to, if anything: its array, object or spread. */
function destructuringHolder(node: ts.Node, parent: ts.Node) {
  if (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent)) {
    return parent;
  }
  if (ts.isSpreadAssignment(parent) || (ts.isShorthandPropertyAssignment(parent) && parent.name === node)) {
    return parent.parent;
  }
  return ts.isPropertyAssignment(parent) && parent.initializer === node ? parent.parent : undefined;
}

/** What the parent of `node` says of it: written to, read, or neither, when it may be a place in a destructuring. */
function writtenByParent(node: ts.Node): boolean | undefined {
  const { parent } = node;
  if (ts.isBinaryExpression(parent) && parent.left === node) {
    return isAssignment(parent.operatorToken.kind);
  }
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
    return parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken;
  }
  if ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === node) {
    return true;
  }
  return undefined;
}

function outermostWrapper(node: ts.Node) {
  let outermost = node;
  while (isWrapper(outermost.parent)) {
    outermost = outermost.parent;
  }
  return outermost;
}

/**
 * Whether the identifier `name` is written to rather than read: through any wrapper, the target of `=` or of a
 * compound assignment, of `++` or `--`, of the head of `for … of` or `for … in`, or a place in an array or object
 * literal that is itself such a target, at any depth. A default, as in `[name = f] = …`, is an assignment too.
 */
export function assignedTo(name: ts.Identifier) {
  let node: ts.Node = name;
  for (;;) {
    node = outermostWrapper(node);
    const written = writtenByParent(node);
    if (written !== undefined) {
      return written;
    }
    const holder = destructuringHolder(node, node.parent);
    if (!holder) {
      return false;
    }
    node = holder;
  }
}
