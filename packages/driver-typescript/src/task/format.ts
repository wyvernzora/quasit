import { parse } from "acorn";
import ts from "typescript";

import type { TaskFormat } from "@quasit/core";

import { checkModule } from "./module-shape.js";

function checkImports(node: ts.Node) {
  if (ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword) {
    throw new Error("task.ts must be self-contained");
  }
  ts.forEachChild(node, checkImports);
}

function transpile(source: string) {
  return ts.transpileModule(source, {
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
}

function refuseDiagnostic(problem: ts.Diagnostic | undefined) {
  if (!problem) {
    return;
  }
  const position = problem.file?.getLineAndCharacterOfPosition(problem.start ?? 0);
  const location = position ? ":" + String(position.line + 1) + ":" + String(position.character + 1) : "";
  throw new Error("task.ts" + location + ": " + ts.flattenDiagnosticMessageText(problem.messageText, "\n"));
}

function compile(source: string) {
  const result = transpile(source);
  refuseDiagnostic(result.diagnostics?.[0]);
  // Isolated transpilation can still emit invalid ESM, e.g. duplicate default exports.
  checkModule(parse(result.outputText, { ecmaVersion: "latest", sourceType: "module" }));
  return result.outputText;
}

/** A task.ts module, compiled once at load so a syntax or import error never reaches dispatch. */
export const typescriptTask: TaskFormat = {
  file: "task.ts",
  prepare: () => source => ({ version: 1, payload: { source: compile(source) } }),
};
