import { parse, type Program } from "acorn";
import ts from "typescript";

import type { TaskFormat } from "@quasit/core";

function checkModule(program: Program) {
  const functions = new Set<string>();
  let defaultName: string | undefined;
  for (const node of program.body) {
    if (
      node.type === "ImportDeclaration" ||
      node.type === "ExportAllDeclaration" ||
      (node.type === "ExportNamedDeclaration" && node.source)
    )
      throw new Error("task.ts must be self-contained");
    if (node.type === "ExportNamedDeclaration") {
      for (const { exported, local } of node.specifiers) {
        const name = exported.type === "Identifier" ? exported.name : exported.value;
        if (name === "default" && local.type === "Identifier") defaultName = local.name;
      }
    }
    const item = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    if (item?.type === "FunctionDeclaration" && !item.generator) functions.add(item.id.name);
    if (item?.type === "VariableDeclaration" && item.kind === "const") {
      for (const { id, init } of item.declarations) {
        if (
          id.type === "Identifier" &&
          (init?.type === "ArrowFunctionExpression" || (init?.type === "FunctionExpression" && !init.generator))
        )
          functions.add(id.name);
      }
    }
  }
  const entry = program.body.find(node => node.type === "ExportDefaultDeclaration")?.declaration;
  if (entry?.type === "Identifier") defaultName = entry.name;
  if (defaultName && functions.has(defaultName)) return;
  if (entry?.type === "ArrowFunctionExpression") return;
  if ((entry?.type === "FunctionDeclaration" || entry?.type === "FunctionExpression") && !entry.generator) return;
  throw new Error("task.ts must default-export a function (input, { tools })");
}

function checkImports(node: ts.Node) {
  if (ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword)
    throw new Error("task.ts must be self-contained");
  ts.forEachChild(node, checkImports);
}

function compile(source: string) {
  const result = ts.transpileModule(source, {
    fileName: "task.ts",
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: true,
      removeComments: true,
      newLine: ts.NewLineKind.LineFeed,
    },
    transformers: {
      before: [
        () => file => {
          checkImports(file);
          return file;
        },
      ],
    },
  });
  const problem = result.diagnostics?.[0];
  if (problem) {
    const pos = problem.file?.getLineAndCharacterOfPosition(problem.start ?? 0);
    const location = pos ? ":" + String(pos.line + 1) + ":" + String(pos.character + 1) : "";
    throw new Error("task.ts" + location + ": " + ts.flattenDiagnosticMessageText(problem.messageText, "\n"));
  }
  // Isolated transpilation can still emit invalid ESM, e.g. duplicate default exports.
  checkModule(parse(result.outputText, { ecmaVersion: "latest", sourceType: "module" }));
  return result.outputText;
}

/** A task.ts module, compiled once at load so a syntax or import error never reaches dispatch. */
export const typescriptTask: TaskFormat = {
  file: "task.ts",
  prepare: () => source => ({ version: 1, payload: { source: compile(source) } }),
};
