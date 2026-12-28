/** A path of the API with each segment of a name escaped, so that a name cannot reach another route. */
export function named(prefix: string, name: string) {
  return prefix + name.split("/").map(encodeURIComponent).join("/");
}

/** The path of a run, its ID escaped as one segment, as the server names it. */
export const runPath = (runId: string) => "/runs/" + encodeURIComponent(runId);

/**
 * How long the page waits for an answer: past the 60 seconds the server gives a check or a read of the workspace, its
 * wait in line included. A request that gave up sooner would lose an answer the server was still going to give: a
 * check is stopped, even one that still waits in line, and what a read finds is dropped.
 */
export const deadlineMs = 70_000;
