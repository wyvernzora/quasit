import ts from "typescript";

import { compilerHost } from "./compiler-host.js";
import { defaultExportPosition } from "./default-export.js";
import { sourcePosition } from "./position.js";
import { taskFacts, type TaskFacts } from "./references/facts.js";

/** A problem TypeScript found in one task's own file or in its generated declarations, with its position from 1. */
export interface TypeProblem {
  readonly file: "task.ts" | "types.d.ts";
  readonly line: number;
  readonly column: number;
  readonly code: string;
  readonly message: string;
}

/** The sandbox runs the transpile target's built-ins: no DOM, no Node, no ambient packages. */
const compilerOptions: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2022.d.ts"],
  types: [],
  verbatimModuleSyntax: true,
  isolatedModules: true,
  skipLibCheck: true,
};

/** Holds the default export to the contracts, however the task types it. */
const contractCheck = `import type { Input, Output, Context } from "./types.js";
import task from "./task.js";
export const checked: (input: Input, context: Context) => Output | Promise<Output> = task;
`;

const taskFile = /^\/tasks\/(\d+)\/(.*)$/;

interface DiagnosticPlace {
  readonly file: ts.SourceFile;
  readonly start: number;
  readonly index: string;
  readonly name: string;
}

/**
 * Type-check every task in one program: each `task.ts` beside its generated `types.d.ts`, as itself and through its
 * default export against the generated contract, and analyse its code. Nothing outside the given texts and
 * TypeScript's own library is read.
 */
export function typeCheck(tasks: readonly { readonly source: string; readonly declarations: string }[]) {
  const files = taskFiles(tasks);
  const program = ts.createProgram([...files.keys()], compilerOptions, compilerHost(files, compilerOptions));
  const problems = tasks.map((): TypeProblem[] => []);
  for (const diagnostic of [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()]) {
    addProblem(program, diagnostic, problems);
  }
  const checker = program.getTypeChecker();
  return problems.map((diagnosed, index) => {
    const facts = factsOf(program, checker, index);
    return { references: facts.references, problems: [...diagnosed, ...facts.problems] };
  });
}

function taskFiles(tasks: readonly { readonly source: string; readonly declarations: string }[]) {
  const files = new Map<string, string>();
  tasks.forEach(({ source, declarations }, index) => {
    files.set(`/tasks/${String(index)}/task.ts`, source);
    files.set(`/tasks/${String(index)}/types.d.ts`, declarations);
    files.set(`/tasks/${String(index)}/check.ts`, contractCheck);
  });
  return files;
}

function addProblem(program: ts.Program, diagnostic: ts.Diagnostic, problems: TypeProblem[][]) {
  const { file, start = 0 } = diagnostic;
  const [, index = "", name = ""] = taskFile.exec(file?.fileName ?? "") ?? [];
  const task = problems[Number(index)];
  if (!file || !task) {
    return;
  }
  const code = "TS" + String(diagnostic.code);
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
  const position = problemPosition(program, { file, start, index, name });
  task.push({ file: name === "types.d.ts" ? name : "task.ts", ...position, code, message });
}

/** A problem of the contract is the default export's. */
function problemPosition(program: ts.Program, { file, start, index, name }: DiagnosticPlace) {
  if (name !== "check.ts") {
    return sourcePosition(file, start);
  }
  const taskSource = program.getSourceFile(`/tasks/${index}/task.ts`);
  return taskSource ? sourcePosition(taskSource, defaultExportPosition(taskSource)) : sourcePosition(file, 0);
}

function factsOf(program: ts.Program, checker: ts.TypeChecker, index: number): TaskFacts {
  const code = program.getSourceFile(`/tasks/${String(index)}/task.ts`);
  const types = program.getSourceFile(`/tasks/${String(index)}/types.d.ts`);
  return code && types ? taskFacts(checker, code, types) : { references: [], problems: [] };
}
