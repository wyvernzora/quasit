import type { Show } from "../notifications/words.js";
import { filterStatuses } from "../runs/status.js";

import type { Route } from "./hashes.js";

/**
 * The runs: the list, with `?automation=<id>` and `?status=<status>` narrowing it to an automation's runs and to a
 * status the list offers, or a run by `/<runId>` and one of its calls by `/<invocationId>`.
 */
export function runsRoute(first: string | undefined, second: string | undefined, query: string | undefined): Route {
  const params = new URLSearchParams(query);
  // The second is what an old link has.
  const automation = params.get("automation") ?? params.get("workflow");
  const status = filterStatuses.find(each => each === params.get("status"));
  if (!first) {
    return { view: "runs", ...(automation && { automation }), ...(status && { status }) };
  }
  return { view: "runs", runId: first, invocationId: second === "" ? undefined : second };
}

/** The hash of the run list narrowed to runs with a status. */
export const statusHash = (status: string) => "#runs?" + new URLSearchParams({ status }).toString();

const shows = ["problems", "failed"] as const;

/** The Notifications screen, with `?show=problems` or `?show=failed` narrowing it; any other shows everything. */
export function notificationsRoute(query: string | undefined): Route {
  const show = shows.find(each => each === new URLSearchParams(query).get("show"));
  return show ? { view: "notifications", show } : { view: "notifications" };
}

/** The hash of the Notifications screen showing `show`. */
export const notificationsHash = (show: Show) =>
  show === "all" ? "#notifications" : "#notifications?" + new URLSearchParams({ show }).toString();
