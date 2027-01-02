import type { Route } from "./hashes.js";

/** The review of going back to what an activation made live, with `?task=` for the task whose history led there. */
export function goBackRoute(activationId: string, query: string | undefined): Route {
  const task = new URLSearchParams(query).get("task");
  return { view: "go-back", activationId, ...(task && { task }) };
}

/** The hash of that review. */
export const goBackHash = (activationId: string, taskId: string) =>
  "#go-back/" + encodeURIComponent(activationId) + "?" + new URLSearchParams({ task: taskId }).toString();
