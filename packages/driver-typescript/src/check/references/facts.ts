import ts from "typescript";

import { defaultExportPosition } from "../default-export.js";
import { sourcePosition } from "../position.js";
import type { TypeProblem } from "../program.js";

import { exportProblem } from "./export-function.js";
import { checkTree, refusals } from "./untraceable.js";
import { toolUses, type ToolsTypes } from "./uses.js";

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

/** `Context` of the declarations `types` and the type of its `tools`. A task with no binding has nothing to read. */
function toolsTypes(checker: ts.TypeChecker, types: ts.SourceFile): ToolsTypes | undefined {
  const module = checker.getSymbolAtLocation(types);
  const symbol = module && checker.getExportsOfModule(module).find(({ name }) => name === "Context");
  if (!symbol) {
    return undefined;
  }
  const context = checker.getDeclaredTypeOfSymbol(symbol);
  const property = checker.getPropertyOfType(context, "tools");
  const tools = property && checker.getTypeOfSymbol(property);
  const aliases = new Set(tools?.getProperties().map(({ name }) => name));
  // An empty type literal is one type wherever it is written, so it would identify nothing.
  return tools && aliases.size ? { context, tools, aliases } : undefined;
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
  if (!known) {
    return { references, problems };
  }
  const refuse = refusals(file, problems);
  const exported = exportProblem(checker, file, known.context);
  if (exported) {
    refuse(defaultExportPosition(file), exported);
  }
  const uses = toolUses(checker, known, (alias, name) => {
    references.push({ alias, ...sourcePosition(file, name.getStart(file)) });
  });
  checkTree({ checker, file, known, uses, refuse }, file);
  references.sort((a, b) => a.line - b.line || a.column - b.column);
  return { references, problems };
}
