import { explained } from "./draft-refusal.js";
import { ClientError, isObject, requestServer } from "./server-request.js";

const isCommit = (value: unknown): value is string =>
  typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

/** A version the server gives a draft: a whole number above 0, since 0 asks for a new draft. */
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/**
 * One request to a draft's route, with a refusal explained. A 404 resolves with undefined when `missing` allows it, and
 * `unanswered` is added to the line of a request that got no complete answer.
 */
async function draftRequest(
  server: string,
  path: string,
  timeoutMs: number,
  body: string,
  method = "POST",
  missing = false,
  unanswered = "",
) {
  try {
    return await requestServer(server, path, timeoutMs, body, 200, method);
  } catch (error) {
    if (!(error instanceof ClientError)) throw error;
    if (missing && error.refusal?.status === 404) return undefined;
    if (!error.refusal && unanswered) throw new ClientError(error.message + unanswered);
    throw explained(error);
  }
}

/** Delete the draft `name`, which may not exist. */
export async function deleteDraft(server: string, name: string) {
  await draftRequest(server, "/drafts/" + name, 30_000, "", "DELETE", true);
}

/** Create the draft `name` anew with `overlay`, and resolve with its version and the commit the server made it on. */
export async function writeDraft(server: string, name: string, overlay: object) {
  const body = JSON.stringify({ version: 0, overlay });
  const answer = await draftRequest(server, "/drafts/" + name, 30_000, body, "PUT");
  if (!isObject(answer) || !isVersion(answer.version) || !isCommit(answer.base))
    throw new ClientError("The server's answer is not a stored draft");
  return { version: answer.version, base: answer.base };
}

/** The answer of a publish: the commit deployed now, the one before and the draft's name. */
export interface Published {
  readonly commit: string;
  readonly previous: string;
  readonly draft: string;
}

/**
 * Publish `version` of the draft `name` with `message`, waiting five minutes at most: a publish waits its turn behind
 * pulls and other publishes and then checks the whole workspace.
 */
export async function publishDraft(server: string, name: string, version: number, message: string) {
  const body = JSON.stringify({ version, message });
  const unanswered = ": the publish may still go through, so ask GET /commit before trying again";
  const answer = await draftRequest(server, `/drafts/${name}/publish`, 300_000, body, "POST", false, unanswered);
  const { commit, previous, draft } = isObject(answer) ? answer : {};
  if (!isCommit(commit) || !isCommit(previous) || typeof draft !== "string")
    throw new ClientError("The server's answer is not a publish");
  return { commit, previous, draft } satisfies Published;
}
