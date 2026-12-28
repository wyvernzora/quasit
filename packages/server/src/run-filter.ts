import { runOrigins, type RunSummary } from "@quasit/core";

/** Every value a query gives for a parameter, as Hono's `c.req.queries` answers. */
export type QueryValues = (name: string) => string[] | undefined;

/** Each parameter named at most once and never empty, its value or `undefined`; `undefined` when one is given wrongly. */
export function parameters(values: QueryValues, names: readonly string[]): (string | undefined)[] | undefined {
  const given: (string | undefined)[] = [];
  for (const name of names) {
    const all = values(name);
    if (all !== undefined && (all.length !== 1 || all[0] === "")) return undefined;
    given.push(all?.[0]);
  }
  return given;
}

/** What narrows a list or a count of runs, each as a query gives it, absent when not given. */
export interface RunsAsked {
  readonly task?: string | undefined;
  readonly test?: string | undefined;
  readonly workflow?: string | undefined;
  readonly origin?: string | undefined;
}

/**
 * The runs `task`, `test`, `workflow` and `origin` keep, read the same way for every route that lists or counts runs;
 * `undefined` when one is given wrongly.
 */
export function runFilter(values: QueryValues): ((summary: RunSummary) => boolean) | undefined {
  const given = parameters(values, ["task", "test", "workflow", "origin"]);
  if (!given) return undefined;
  const [task, test, workflow, origin] = given;
  if (test !== undefined && test !== "true" && test !== "false") return undefined;
  if (origin !== undefined && !(runOrigins as readonly string[]).includes(origin)) return undefined;
  return runsKept({ task, test, workflow, origin });
}

/** The runs that what is asked keeps, all of it together. */
export function runsKept({ task, test, workflow, origin }: RunsAsked): (summary: RunSummary) => boolean {
  return summary =>
    (task === undefined || summary.task === task) &&
    (test === undefined || (summary.test === true) === (test === "true")) &&
    (workflow === undefined || summary.workflow?.id === workflow) &&
    (origin === undefined || summary.origin === origin);
}
