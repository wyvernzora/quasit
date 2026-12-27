import ts from "typescript";

import { exportProblem } from "./context-parameter.js";
import { defaultExport } from "./default-export.js";
import { ownType } from "./own-type.js";
import { scopeProblem } from "./scope-uses.js";
import { sourcePosition } from "./source-position.js";
import { toolUses, type ToolsTypes } from "./tool-uses.js";
import type { TypeProblem } from "./type-check.js";

/** A place in a task's `task.ts` that names one of its tools, with its position from 1. */
export interface ToolReference {
  readonly alias: string;
  readonly line: number;
  readonly column: number;
}

/** What the analysis of one task's code found, and the problems that keep it from reading that truthfully. */
export interface TaskFacts {
  readonly references: readonly ToolReference[];
  readonly problems: readonly TypeProblem[];
}

const toolsMessage =
  '`tools` is used only by naming a tool, as `tools.name` or `tools["name"]`, or by passing it to a function of this ' +
  'file whose parameter is `Context["tools"]`';
const contextMessage =
  "The context is used only as `context.tools`, by destructuring it, or by passing it to a function of this file " +
  "whose parameter is `Context`";

/** `Context` of the declarations `types` and the type of its `tools`. A task with no binding has nothing to read. */
function toolsTypes(checker: ts.TypeChecker, types: ts.SourceFile): ToolsTypes | undefined {
  const module = checker.getSymbolAtLocation(types);
  const symbol = module && checker.getExportsOfModule(module).find(({ name }) => name === "Context");
  if (!symbol) return undefined;
  const context = checker.getDeclaredTypeOfSymbol(symbol);
  const property = checker.getPropertyOfType(context, "tools");
  const tools = property && checker.getTypeOfSymbol(property);
  const aliases = new Set(tools?.getProperties().map(({ name }) => name));
  // An empty type literal is one type wherever it is written, so it would identify nothing.
  return tools && aliases.size ? { context, tools, aliases } : undefined;
}

/** Whether an identifier only names what its parent declares or reaches, rather than being a value. */
function nameOnly(node: ts.Node) {
  const parent = node.parent as ts.Node & { name?: ts.Node; propertyName?: ts.Node; label?: ts.Node };
  if (ts.isShorthandPropertyAssignment(parent)) return false;
  return parent.name === node || parent.propertyName === node || parent.label === node || ts.isQualifiedName(parent);
}

/**
 * Whether nothing under `node` runs: a type, or an interface, whose computed names are types too. The expression of a
 * class's `extends` and of an instantiation such as `f<T>` runs, with only its type arguments a type; `implements`
 * names a type.
 */
function typeOnly(node: ts.Node) {
  if (ts.isInterfaceDeclaration(node)) return true;
  if (!ts.isExpressionWithTypeArguments(node)) return ts.isTypeNode(node);
  return ts.isHeritageClause(node.parent) && node.parent.token === ts.SyntaxKind.ImplementsKeyword;
}

/**
 * Analyse the code of one task, `file`, beside its declarations `types`, with the checker of the program that holds
 * both. Every expression is known by its type, so a reference is read from what the code means, whatever a value is
 * called; a type alone, such as `Context["tools"]["list"]`, refers to nothing. A use of the tools or the context that
 * could hide which tool is meant is a problem `untraceable` at that use.
 */
export function taskFacts(checker: ts.TypeChecker, file: ts.SourceFile, types: ts.SourceFile): TaskFacts {
  const references: ToolReference[] = [];
  const problems: TypeProblem[] = [];
  const known = toolsTypes(checker, types);
  if (!known) return { references, problems };
  const refused = new Set<string>();
  // A use inside another, such as `tools` in `tools satisfies object`, can start where it does: said once a place.
  const refuse = (at: number, message: string) => {
    const said = String(at) + " " + message;
    if (refused.has(said)) return;
    refused.add(said);
    problems.push({ file: "task.ts", ...sourcePosition(file, at), code: "untraceable", message });
  };
  const exported = exportProblem(checker, file, known.context);
  if (exported) refuse(defaultExport(file), exported);
  const uses = toolUses(checker, known, (alias, at) => {
    references.push({ alias, ...sourcePosition(file, at.getStart(file)) });
  });
  const visit = (node: ts.Node): void => {
    if (typeOnly(node)) return;
    if (ts.isObjectBindingPattern(node)) {
      const type = checker.getTypeAtLocation(node);
      const message = type === known.tools ? toolsMessage : contextMessage;
      if (type === known.tools || type === known.context)
        for (const element of uses.pattern(node, type)) refuse(element.getStart(file), message);
    } else if (ts.isIdentifier(node) && !nameOnly(node)) {
      const problem = scopeProblem(checker, file, node);
      if (problem) refuse(node.getStart(file), problem);
    }
    if (ts.isExpression(node) && !nameOnly(node) && !ownType(node)) {
      const type = checker.getTypeAtLocation(node);
      if (type === known.tools && !uses.tools(node)) refuse(node.getStart(file), toolsMessage);
      if (type === known.context && !uses.context(node)) refuse(node.getStart(file), contextMessage);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  references.sort((a, b) => a.line - b.line || a.column - b.column);
  return { references, problems };
}
