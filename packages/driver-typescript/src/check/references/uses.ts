import ts from "typescript";

import { sameFileArgument } from "./same-file-call.js";

/** The types of one task's declarations that its tools are known by, and the aliases of its bindings. */
export interface ToolsTypes {
  readonly context: ts.Type;
  readonly tools: ts.Type;
  readonly aliases: ReadonlySet<string>;
}

type RecordReference = (alias: string, name: ts.Node) => void;

interface Reading {
  readonly checker: ts.TypeChecker;
  readonly types: ToolsTypes;
  readonly record: RecordReference;
}

/** The name a destructuring element writes literally, and none for a rest element or a computed name. */
function literalName(element: ts.BindingElement) {
  const name = element.propertyName ?? element.name;
  if (element.dotDotDotToken) {
    return undefined;
  }
  return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : undefined;
}

/** The property or element access whose object is `node`, if it is one: what names the property, and the name it gives literally. */
function access(node: ts.Expression) {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    return { name: parent.name, text: parent.name.text };
  }
  if (!ts.isElementAccessExpression(parent) || parent.expression !== node) {
    return undefined;
  }
  const name = parent.argumentExpression;
  return { name, text: ts.isStringLiteralLike(name) ? name.text : undefined };
}

/** A name that is no tool's either is a member every object has, such as `valueOf`, or one TypeScript refuses. */
function namesTool({ checker, types, record }: Reading, alias: string | undefined, name: ts.Node) {
  if (alias === undefined) {
    return false;
  }
  if (types.aliases.has(alias)) {
    record(alias, name);
  }
  return types.aliases.has(alias) || !checker.getPropertyOfType(types.tools, alias);
}

/** Whether `node` stays a value of exactly `type`: wrapped, or held by a variable or a parameter of that type. */
function keepsType(checker: ts.TypeChecker, node: ts.Expression, type: ts.Type) {
  const { parent } = node;
  if (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent)) {
    return true;
  }
  if (ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) {
    return checker.getTypeFromTypeNode(parent.type) === type;
  }
  if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent)) && parent.initializer === node) {
    return checker.getTypeAtLocation(parent.name) === type;
  }
  return ts.isCallExpression(parent) && sameFileArgument(checker, parent, node, type);
}

function followsTools(reading: Reading, node: ts.Expression) {
  const accessed = access(node);
  return accessed
    ? namesTool(reading, accessed.text, accessed.name)
    : keepsType(reading.checker, node, reading.types.tools);
}

function followsContext({ checker, types }: Reading, node: ts.Expression) {
  const accessed = access(node);
  if (!accessed) {
    return keepsType(checker, node, types.context);
  }
  const { text } = accessed;
  return text === "tools" || (text !== undefined && !checker.getPropertyOfType(types.context, text));
}

function unfollowedElements(reading: Reading, node: ts.ObjectBindingPattern, type: ts.Type) {
  const { checker, types } = reading;
  return node.elements.filter(element => {
    const name = literalName(element);
    if (name === undefined) {
      return true;
    }
    if (type === types.tools) {
      return !namesTool(reading, name, element.propertyName ?? element.name);
    }
    // A default for `tools` would change the binding's type, and with it what is followed.
    return name === "tools" && checker.getTypeAtLocation(element.name) !== types.tools;
  });
}

/**
 * How each expression of the tools or the context type is used. A use either names a tool, which is passed to
 * `record`, keeps the value in a place of the same type, which the analysis then follows, or neither, and is answered
 * false: such a use could hide which tool is meant.
 */
export function toolUses(checker: ts.TypeChecker, types: ToolsTypes, record: RecordReference) {
  const reading: Reading = { checker, types, record };
  return {
    followsTools: (node: ts.Expression) => followsTools(reading, node),
    followsContext: (node: ts.Expression) => followsContext(reading, node),
    unfollowedElements: (node: ts.ObjectBindingPattern, type: ts.Type) => unfollowedElements(reading, node, type),
  };
}

export type ToolUses = ReturnType<typeof toolUses>;
