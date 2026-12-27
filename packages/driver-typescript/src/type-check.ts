import ts from "typescript";

import { compilerHost } from "./compiler-host.js";
import { defaultExport } from "./default-export.js";
import { sourcePosition } from "./source-position.js";
import { taskFacts } from "./task-facts.js";

/** A problem TypeScript found in one task's own file or in its generated declarations, with its position from 1. */
export interface TypeProblem {
  readonly file: "task.ts" | "types.d.ts";
  readonly line: number;
  readonly column: number;
  readonly code: string;
  readonly message: string;
}

/** The sandbox runs the transpile target's built-ins: no DOM, no Node, no ambient packages. */
const options: ts.CompilerOptions = {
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
const contract = `import type { Input, Output, Context } from "./types.js";
import task from "./task.js";
export const checked: (input: Input, context: Context) => Output | Promise<Output> = task;
`;

/**
 * Type-check every task in one program: each `task.ts` beside its generated `types.d.ts`, as itself and through its
 * default export against the generated contract, and analyse its code. Nothing outside the given texts and
 * TypeScript's own library is read.
 */
export function typeCheck(tasks: readonly { readonly source: string; readonly declarations: string }[]) {
  const files = new Map<string, string>();
  tasks.forEach(({ source, declarations }, index) => {
    files.set(`/tasks/${String(index)}/task.ts`, source);
    files.set(`/tasks/${String(index)}/types.d.ts`, declarations);
    files.set(`/tasks/${String(index)}/check.ts`, contract);
  });
  const program = ts.createProgram([...files.keys()], options, compilerHost(files, options));
  const problems = tasks.map((): TypeProblem[] => []);
  const diagnostics = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  for (const diagnostic of diagnostics) {
    const { file, start = 0 } = diagnostic;
    const [, index = "", name = ""] = /^\/tasks\/(\d+)\/(.*)$/.exec(file?.fileName ?? "") ?? [];
    const task = problems[Number(index)];
    if (!file || !task) continue;
    const code = "TS" + String(diagnostic.code);
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const own = program.getSourceFile(`/tasks/${index}/task.ts`);
    // A problem of the contract is the default export's.
    const at = name === "check.ts" ? (own ? defaultExport(own) : 0) : start;
    const placed = name === "check.ts" && own ? own : file;
    task.push({ file: name === "types.d.ts" ? name : "task.ts", ...sourcePosition(placed, at), code, message });
  }
  const checker = program.getTypeChecker();
  return problems.map((found, index) => {
    const own = program.getSourceFile(`/tasks/${String(index)}/task.ts`);
    const types = program.getSourceFile(`/tasks/${String(index)}/types.d.ts`);
    const facts = own && types ? taskFacts(checker, own, types) : { references: [], problems: [] };
    return { references: facts.references, problems: [...found, ...facts.problems] };
  });
}
