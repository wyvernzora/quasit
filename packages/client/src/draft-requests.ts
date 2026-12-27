import { explained } from "./draft-refusal.js";
import { ClientError, isObject, requestServer } from "./server-request.js";

const isCommit = (value: unknown): value is string =>
  typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

/** A version the server gives a draft: a whole number above 0, since 0 asks for a new draft. */
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/**
 * One request to a draft's route, with a refusal explained. A 404 resolves with undefined when `missing` allows it,
 * `unanswered` is added to the line of a request that got no complete answer, and `stale` replaces the line of a `409`
 * `stale`.
 */
async function draftRequest(
  server: string,
  path: string,
  timeoutMs: number,
  body: string | undefined,
  method = "POST",
  missing = false,
  unanswered = "",
  stale = "",
) {
  try {
    return await requestServer(server, path, timeoutMs, body, 200, method);
  } catch (error) {
    if (!(error instanceof ClientError)) throw error;
    if (missing && error.refusal?.status === 404) return undefined;
    const { answer } = error.refusal ?? {};
    if (stale && error.refusal?.status === 409 && isObject(answer) && answer.code === "stale")
      throw new ClientError(stale);
    if (!error.refusal && unanswered) throw new ClientError(error.message + unanswered);
    throw explained(error, method);
  }
}

/** The version of the draft `name`, or 0 when there is none, which is the version a write that creates it names. */
export async function draftVersion(server: string, name: string) {
  const answer = await draftRequest(server, "/drafts/" + name, 30_000, undefined, "GET", true);
  if (answer === undefined) return 0;
  if (!isObject(answer) || !isVersion(answer.version))
    throw new ClientError("The server's answer is not a stored draft");
  return answer.version;
}

/**
 * Replace the draft `name` at `version` with `overlay` on `base`, the commit the overlay was computed against, in one
 * write that the server refuses unless `base` is the commit it runs, and resolve with the draft's new version.
 */
export async function writeDraft(server: string, name: string, version: number, overlay: object, base: string) {
  const body = JSON.stringify({ version, overlay, base });
  const stale = `The server moved from ${base.slice(0, 12)} while the changes were sent, so nothing was published: fetch its commit, move the checkout onto it, then try again`;
  const answer = await draftRequest(server, "/drafts/" + name, 30_000, body, "PUT", false, "", stale);
  if (!isObject(answer) || !isVersion(answer.version) || !isCommit(answer.base))
    throw new ClientError("The server's answer is not a stored draft");
  return answer.version;
}

/** The answer of a publish: the commit deployed now, the one before and the draft's name. */
export interface Published {
  readonly commit: string;
  readonly previous: string;
  readonly draft: string;
}

/**
 * Publish `version` of the draft `name` with `message` directly on `base`, which the server refuses once it runs
 * another commit, waiting five minutes at most: a publish waits its turn behind pulls and other publishes and then
 * checks the whole workspace.
 */
export async function publishDraft(server: string, name: string, version: number, message: string, base: string) {
  const body = JSON.stringify({ version, message, base });
  const unanswered = ": the publish may still go through, so ask GET /commit before trying again";
  const answer = await draftRequest(server, `/drafts/${name}/publish`, 300_000, body, "POST", false, unanswered);
  const { commit, previous, draft } = isObject(answer) ? answer : {};
  if (!isCommit(commit) || !isCommit(previous) || typeof draft !== "string")
    throw new ClientError("The server's answer is not a publish");
  return { commit, previous, draft } satisfies Published;
}
