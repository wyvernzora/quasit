import ts from "typescript";

import { sourcePosition } from "./source-position.js";
import { toolUses, type ToolsTypes } from "./tool-uses.js";

/** A place in a task's `task.ts` that names one of its tools, with its position from 1. */
export interface ToolReference {
  readonly alias: string;
  readonly line: number;
  readonly column: number;
}

/** What the analysis of one task's code found. */
export interface TaskFacts {
  readonly references: readonly ToolReference[];
}

/** The type of `tools` in `Context` of the declarations `types`. */
function toolsTypes(checker: ts.TypeChecker, types: ts.SourceFile): ToolsTypes | undefined {
  const module = checker.getSymbolAtLocation(types);
  const symbol = module && checker.getExportsOfModule(module).find(({ name }) => name === "Context");
  if (!symbol) return undefined;
  const context = checker.getDeclaredTypeOfSymbol(symbol);
  const property = checker.getPropertyOfType(context, "tools");
  const tools = property && checker.getTypeOfSymbol(property);
  const aliases = new Set(tools?.getProperties().map(({ name }) => name));
  return tools ? { tools, aliases } : undefined;
}

/**
 * Analyse the code of one task, `file`, beside its declarations `types`, with the checker of the program that holds
 * both. Every expression is known by its type, so a reference is read from what the code means, whatever a value is
 * called.
 */
export function taskFacts(checker: ts.TypeChecker, file: ts.SourceFile, types: ts.SourceFile): TaskFacts {
  const references: ToolReference[] = [];
  const known = toolsTypes(checker, types);
  if (!known) return { references };
  const uses = toolUses(known, (alias, at) => {
    references.push({ alias, ...sourcePosition(file, at.getStart(file)) });
  });
  const visit = (node: ts.Node): void => {
    if (ts.isObjectBindingPattern(node)) {
      if (checker.getTypeAtLocation(node) === known.tools) uses.pattern(node);
    } else if (ts.isExpression(node) && checker.getTypeAtLocation(node) === known.tools) uses.tools(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  references.sort((a, b) => a.line - b.line || a.column - b.column);
  return { references };
}
