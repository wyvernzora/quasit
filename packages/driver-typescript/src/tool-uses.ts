import ts from "typescript";

/** The types of one task's declarations that its tools are known by, and the aliases of its bindings. */
export interface ToolsTypes {
  readonly tools: ts.Type;
  readonly aliases: ReadonlySet<string>;
}

/** The name a destructuring element writes literally, and none for a rest element or a computed name. */
function literalName(element: ts.BindingElement) {
  const name = element.propertyName ?? element.name;
  if (element.dotDotDotToken) return undefined;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : undefined;
}

/** The property or element access whose object is `node`, if it is one: what names the property, and the name it gives literally. */
function access(node: ts.Expression) {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node)
    return { at: parent.name, name: parent.name.text };
  if (!ts.isElementAccessExpression(parent) || parent.expression !== node) return undefined;
  const at = parent.argumentExpression;
  return { at, name: ts.isStringLiteralLike(at) ? at.text : undefined };
}

/** How each expression of the tools type is used: one that names a tool literally is passed to `record`. */
export function toolUses(types: ToolsTypes, record: (alias: string, at: ts.Node) => void) {
  const named = (alias: string, at: ts.Node) => {
    if (types.aliases.has(alias)) record(alias, at);
  };
  return {
    /** A use of an expression of the tools type. */
    tools(node: ts.Expression) {
      const found = access(node);
      if (found?.name !== undefined) named(found.name, found.at);
    },
    /** A destructuring of the tools type. */
    pattern(node: ts.ObjectBindingPattern) {
      for (const element of node.elements) {
        const name = literalName(element);
        if (name !== undefined) named(name, element.propertyName ?? element.name);
      }
    },
  };
}
