import { parse } from "acorn";
import ts from "typescript";

import { type TaskFormat, TaskRefusal } from "@quasit/core";

import { checkModule, notSelfContained } from "./module-shape.js";

/** What the language itself spells, as `}` and `return`. A compiler quotes these and what the author wrote alike. */
const spellings = new Set(
  Array.from({ length: ts.SyntaxKind.LastToken + 1 }, (_, kind: ts.SyntaxKind) => ts.tokenToString(kind)),
);

function withoutExcerpts(message: string) {
  const text = message.replace(/^(Invalid regular expression: )\/.*\//s, "$1/…/");
  // A quoted name can hold quotes itself, so all from the first to the last is one piece.
  return text.replace(/'(.*)'/s, (piece, quoted: string) => (spellings.has(quoted) ? piece : "'…'"));
}

function positionOf(file: ts.SourceFile, start: number) {
  const { line, character } = file.getLineAndCharacterOfPosition(start);
  return { line: line + 1, column: character + 1 };
}

function checkImports(file: ts.SourceFile) {
  const refuse = (node: ts.Node) => {
    throw notSelfContained(positionOf(file, node.getStart(file)));
  };
  // Each level of the source takes its frame from the stack, so it is handed on as it is and holds little.
  const visit = (node: ts.Node) => {
    if (ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword) {
      refuse(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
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
  const position = problem.file && positionOf(problem.file, problem.start ?? 0);
  const location = position ? ":" + String(position.line) + ":" + String(position.column) : "";
  const text = ts.flattenDiagnosticMessageText(problem.messageText, "\n");
  throw new TaskRefusal("task.ts" + location + ": " + text, {
    field: "source",
    reason: "TS" + String(problem.code),
    explanation: withoutExcerpts(text),
    ...position,
  });
}

/** Acorn turns an overflow of the stack into an error like that of a mistake, and only the text tells them apart. */
const isOverflow = ({ message }: SyntaxError) => /^Not enough stack space to parse input \(\d+:\d+\)$/.test(message);

function parseModule(code: string) {
  try {
    return parse(code, { ecmaVersion: "latest", sourceType: "module" });
  } catch (error) {
    // Acorn marks its own errors so. Any other is a failure of the host, and so is an overflow.
    if (!(error instanceof SyntaxError && "raisedAt" in error) || isOverflow(error)) {
      throw error;
    }
    // The position is one in the compiled text, which the author never sees.
    const explanation = withoutExcerpts(error.message.replace(/ \(\d+:\d+\)$/, ""));
    throw new TaskRefusal(error.message, { field: "source", reason: "invalid_module", explanation });
  }
}

function compile(source: string) {
  const result = transpile(source);
  refuseDiagnostic(result.diagnostics?.[0]);
  // Isolated transpilation can still emit invalid ESM, e.g. duplicate default exports.
  checkModule(parseModule(result.outputText));
  return result.outputText;
}

/** A task.ts module, compiled once at load so a syntax or import error never reaches dispatch. */
export const typescriptTask: TaskFormat = {
  file: "task.ts",
  prepare: () => source => ({ version: 1, payload: { source: compile(source) } }),
};
