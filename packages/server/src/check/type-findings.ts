import type { checkTasks } from "@quasit/driver-typescript";

import type { Diagnostic } from "./diagnostics.js";
import type { TypedTask } from "./bindings.js";

/** A place in a task's `task.ts` that names one of its tools, at a position counted from 1. */
export interface Reference {
  readonly file: string;
  readonly alias: string;
  readonly line: number;
  readonly column: number;
}

/** A binding of a TypeScript task whose code never names its tool, placed as an unverified binding is. */
export interface Unreferenced {
  readonly file: string;
  readonly alias: string;
}

const byFile = (a: { file: string }, b: { file: string }) => (a.file === b.file ? 0 : a.file < b.file ? -1 : 1);

type CheckResult = Awaited<ReturnType<typeof checkTasks>>[number];

/** Where `result`'s task names each of its tools, and the bindings `file` of the task writes that it never names. */
function recordReferences(
  findings: { readonly references: Reference[]; readonly unreferenced: Unreferenced[] },
  { directory, job, file }: Pick<TypedTask, "directory" | "job"> & { readonly file: string },
  result: CheckResult,
) {
  const { references, unreferenced } = findings;
  const named = new Set(result.references.map(({ alias }) => alias));
  // One at a time: a spread of them all could pass more arguments than a call takes.
  for (const reference of result.references) {
    references.push({ file: directory + "/task.ts", ...reference });
  }
  unreferenced.push(...job.tools.filter(({ alias }) => !named.has(alias)).map(({ alias }) => ({ file, alias })));
}

/**
 * The type-check's findings: its diagnostics, where each task names its tools and the bindings it never names, and
 * the declarations of each task a checkout holds, by where they belong.
 */
export async function typeFindings(
  typed: readonly TypedTask[],
  run: (tasks: TypedTask["job"][]) => ReturnType<typeof checkTasks>,
) {
  const diagnostics: Diagnostic[] = [];
  const references: Reference[] = [];
  const unreferenced: Unreferenced[] = [];
  const types: Record<string, string> = {};
  const checked = typed.length ? await run(typed.map(({ job }) => job)) : [];
  typed.forEach(({ directory, at, job }, index) => {
    const result = checked[index];
    if (!result) {
      return;
    }
    const file = directory + "/task.yaml";
    if (result.declarations === undefined) {
      diagnostics.push({ file, code: "untyped", message: "The task's own schemas could not be converted to types" });
    } else if (directory.startsWith("tasks/")) {
      types[directory + "/types.d.ts"] = result.declarations;
    }
    for (const alias of result.untyped) {
      const message = `The schemas the tool ${alias} binds could not be converted to types; it is typed as unknown`;
      const position = at(["tools", job.tools.findIndex(tool => tool.alias === alias)]);
      diagnostics.push({ file, ...position, code: "untyped", message });
    }
    for (const { file: name, ...problem } of result.problems) {
      diagnostics.push({ file: directory + "/" + name, ...problem });
    }
    if (result.declarations === undefined) {
      return;
    }
    recordReferences({ references, unreferenced }, { directory, job, file }, result);
  });
  references.sort((a, b) => byFile(a, b) || a.line - b.line || a.column - b.column);
  unreferenced.sort((a, b) => byFile(a, b) || (a.alias === b.alias ? 0 : a.alias < b.alias ? -1 : 1));
  return { diagnostics, references, unreferenced, types };
}
