/** A path of the API with each segment of a name escaped, so that a name cannot reach another route. */
export function named(prefix: string, name: string) {
  return prefix + name.split("/").map(encodeURIComponent).join("/");
}

/** The path of a run, its ID escaped as one segment, as the server names it. */
export const runPath = (runId: string) => "/runs/" + encodeURIComponent(runId);
