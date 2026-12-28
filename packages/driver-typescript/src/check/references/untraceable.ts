import ts from "typescript";

import { sourcePosition } from "../position.js";
import type { TypeProblem } from "../program.js";

import { ownType } from "./own-type.js";
import { scopeProblem } from "./scope.js";
import type { ToolUses, ToolsTypes } from "./uses.js";

const toolsMessage =
  '`tools` is used only by naming a tool, as `tools.name` or `tools["name"]`, or by passing it to a function of this ' +
  'file whose parameter is `Context["tools"]`';
const contextMessage =
  "The context is used only as `context.tools`, by destructuring it, or by passing it to a function of this file " +
  "whose parameter is `Context`";

export interface Analysis {
  readonly checker: ts.TypeChecker;
  readonly file: ts.SourceFile;
  readonly known: ToolsTypes;
  readonly uses: ToolUses;
  readonly refuse: (offset: number, message: string) => void;
}

/** Whether an identifier only names what its parent declares or reaches, rather than being a value. */
function nameOnly(node: ts.Node) {
  const parent = node.parent as ts.Node & { name?: ts.Node; propertyName?: ts.Node; label?: ts.Node };
  if (ts.isShorthandPropertyAssignment(parent)) {
    return false;
  }
  return parent.name === node || parent.propertyName === node || parent.label === node || ts.isQualifiedName(parent);
}

/**
 * Whether nothing under `node` runs: a type, or an interface, whose computed names are types too. The expression of a
 * class's `extends` and of an instantiation such as `f<T>` runs, with only its type arguments a type; `implements`
 * names a type.
 */
function typeOnly(node: ts.Node) {
  if (ts.isInterfaceDeclaration(node)) {
    return true;
  }
  if (!ts.isExpressionWithTypeArguments(node)) {
    return ts.isTypeNode(node);
  }
  return ts.isHeritageClause(node.parent) && node.parent.token === ts.SyntaxKind.ImplementsKeyword;
}

/** A use inside another, such as `tools` in `tools satisfies object`, can start where it does: said once a place. */
export function refusals(file: ts.SourceFile, problems: TypeProblem[]) {
  const refused = new Set<string>();
  return (offset: number, message: string) => {
    const said = String(offset) + " " + message;
    if (refused.has(said)) {
      return;
    }
    refused.add(said);
    problems.push({ file: "task.ts", ...sourcePosition(file, offset), code: "untraceable", message });
  };
}

function refusePattern({ checker, file, known, uses, refuse }: Analysis, node: ts.ObjectBindingPattern) {
  const type = checker.getTypeAtLocation(node);
  if (type !== known.tools && type !== known.context) {
    return;
  }
  const message = type === known.tools ? toolsMessage : contextMessage;
  for (const element of uses.unfollowedElements(node, type)) {
    refuse(element.getStart(file), message);
  }
}

function refuseScopeUse({ checker, file, refuse }: Analysis, node: ts.Identifier) {
  const problem = scopeProblem(checker, file, node);
  if (problem) {
    refuse(node.getStart(file), problem);
  }
}

function refuseExpression({ checker, file, known, uses, refuse }: Analysis, node: ts.Expression) {
  const type = checker.getTypeAtLocation(node);
  if (type === known.tools && !uses.followsTools(node)) {
    refuse(node.getStart(file), toolsMessage);
  }
  if (type === known.context && !uses.followsContext(node)) {
    refuse(node.getStart(file), contextMessage);
  }
}

function checkNode(analysis: Analysis, node: ts.Node) {
  if (ts.isObjectBindingPattern(node)) {
    refusePattern(analysis, node);
  } else if (ts.isIdentifier(node) && !nameOnly(node)) {
    refuseScopeUse(analysis, node);
  }
  if (ts.isExpression(node) && !nameOnly(node) && !ownType(node)) {
    refuseExpression(analysis, node);
  }
}

// A closure, so that each level of a deep tree costs one stack frame.
export function checkTree(analysis: Analysis, root: ts.Node) {
  const visit = (node: ts.Node): void => {
    if (typeOnly(node)) {
      return;
    }
    checkNode(analysis, node);
    ts.forEachChild(node, visit);
  };
  visit(root);
}
