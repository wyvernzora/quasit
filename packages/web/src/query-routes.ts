import type { Route } from "./route.js";
import { filterStatuses } from "./run-status.js";

/**
 * The runs: the list, with `?workflow=<id>` and `?status=<status>` narrowing it to a workflow's runs and to a status
 * the list offers, or a run by `/<runId>` and one of its calls by `/<invocationId>`.
 */
export function runsRoute(first: string | undefined, second: string | undefined, query: string | undefined): Route {
  const params = new URLSearchParams(query);
  const workflow = params.get("workflow");
  const status = filterStatuses.find(each => each === params.get("status"));
  if (!first) return { view: "runs", ...(workflow && { workflow }), ...(status && { status }) };
  return { view: "runs", runId: first, invocationId: second === "" ? undefined : second };
}

/** The hash of the run list narrowed to runs with a status. */
export const statusHash = (status: string) => "#runs?" + new URLSearchParams({ status }).toString();
