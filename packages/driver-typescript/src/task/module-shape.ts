import type { ExportDefaultDeclaration, Expression, Program, VariableDeclaration } from "acorn";

import { type TaskProblem, TaskRefusal } from "@quasit/core";

export const notSelfContained = (position?: Pick<TaskProblem, "line" | "column">) =>
  new TaskRefusal("task.ts must be self-contained", { field: "source", reason: "not_self_contained", ...position });

function isPlainFunction(node: ExportDefaultDeclaration["declaration"] | Expression | null | undefined) {
  if (node?.type === "ArrowFunctionExpression") {
    return true;
  }
  return (node?.type === "FunctionDeclaration" || node?.type === "FunctionExpression") && !node.generator;
}

export function checkModule(program: Program) {
  refuseModuleReferences(program);
  const functions = localFunctions(program);
  const entry = program.body.find(node => node.type === "ExportDefaultDeclaration")?.declaration;
  const defaultName = entry?.type === "Identifier" ? entry.name : nameExportedAsDefault(program);
  if (defaultName && functions.has(defaultName)) {
    return;
  }
  if (isPlainFunction(entry)) {
    return;
  }
  throw new TaskRefusal("task.ts must default-export a function (input, { tools })", {
    field: "source",
    reason: "no_default_function",
  });
}

function refuseModuleReferences(program: Program) {
  for (const node of program.body) {
    if (
      node.type === "ImportDeclaration" ||
      node.type === "ExportAllDeclaration" ||
      (node.type === "ExportNamedDeclaration" && node.source)
    ) {
      throw notSelfContained();
    }
  }
}

/** The local name that `export { name as default }` exports, the last one when there are several. */
function nameExportedAsDefault(program: Program) {
  let defaultName: string | undefined;
  for (const node of program.body) {
    if (node.type !== "ExportNamedDeclaration") {
      continue;
    }
    for (const { exported, local } of node.specifiers) {
      const name = exported.type === "Identifier" ? exported.name : exported.value;
      if (name === "default" && local.type === "Identifier") {
        defaultName = local.name;
      }
    }
  }
  return defaultName;
}

/** The names of the module's function declarations and of its `const`s that hold a function, generators aside. */
function localFunctions(program: Program) {
  const functions = new Set<string>();
  for (const node of program.body) {
    const item = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    if (item?.type === "FunctionDeclaration" && !item.generator) {
      functions.add(item.id.name);
    }
    if (item?.type === "VariableDeclaration" && item.kind === "const") {
      constFunctions(item).forEach(name => functions.add(name));
    }
  }
  return functions;
}

const constFunctions = ({ declarations }: VariableDeclaration) =>
  declarations.flatMap(({ id, init }) => (id.type === "Identifier" && isPlainFunction(init) ? [id.name] : []));
