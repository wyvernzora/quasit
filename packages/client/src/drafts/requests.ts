import { ClientError, isObject, requestServer, type ServerRequest } from "../server/request.js";

import { explained } from "./refusal.js";

const isCommit = (value: unknown): value is string =>
  typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

/** A version of the draft: a whole number, 0 for a store that holds none yet and above 0 for every write. */
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

interface DraftRequest extends Omit<ServerRequest, "expected"> {
  readonly unanswered?: string;
  readonly stale?: string;
}

type DraftFailureLines = Required<Pick<DraftRequest, "method" | "unanswered" | "stale">>;

/**
 * One request to a draft's route, with a refusal explained. `unanswered` is added to the line of a request that got no
 * complete answer, and `stale` replaces the line of a `409` `stale`.
 */
async function draftRequest(server: string, path: string, request: DraftRequest) {
  const { timeoutMs, body, method = "POST", unanswered = "", stale = "" } = request;
  try {
    return await requestServer(server, path, { timeoutMs, body, method });
  } catch (error) {
    if (!(error instanceof ClientError)) {
      throw error;
    }
    throw draftError(error, { method, unanswered, stale });
  }
}

function draftError(error: ClientError, { method, unanswered, stale }: DraftFailureLines) {
  const { answer } = error.refusal ?? {};
  if (stale && error.refusal?.status === 409 && isObject(answer) && answer.code === "stale") {
    return new ClientError(stale);
  }
  if (!error.refusal && unanswered) {
    return new ClientError(error.message + unanswered);
  }
  return explained(error, method);
}

/** The version of the server's draft. */
export async function draftVersion(server: string) {
  const answer = await draftRequest(server, "/draft", { timeoutMs: 30_000, method: "GET" });
  if (!isObject(answer) || !isVersion(answer.version)) {
    throw new ClientError("The server's answer is not a stored draft");
  }
  return answer.version;
}

export interface DraftWrite {
  readonly version: number;
  readonly overlay: object;
  readonly base: string;
}

/**
 * Replace the draft at `version` with `overlay` on `base`, the commit the overlay was computed against, in one
 * write that the server refuses unless `base` is the commit it runs, and resolve with the draft's new version.
 */
export async function writeDraft(server: string, { version, overlay, base }: DraftWrite) {
  const body = JSON.stringify({ version, overlay, base });
  const stale = `The server moved from ${base.slice(0, 12)} while the changes were sent, so nothing was published: fetch its commit, move the checkout onto it, then try again`;
  const answer = await draftRequest(server, "/draft", { timeoutMs: 30_000, body, method: "PUT", stale });
  if (!isObject(answer) || !isVersion(answer.version) || !isCommit(answer.base)) {
    throw new ClientError("The server's answer is not a stored draft");
  }
  return answer.version;
}

/** The answer of a publish: the commit deployed now and the one before. */
export interface Published {
  readonly commit: string;
  readonly previous: string;
}

export interface DraftPublish {
  readonly version: number;
  readonly message: string;
  readonly base: string;
}

/**
 * Publish `version` of the draft with `message` directly on `base`, which the server refuses once it runs
 * another commit, waiting five minutes at most: a publish waits its turn behind pulls and other publishes and then
 * checks the whole workspace.
 */
export async function publishDraft(server: string, { version, message, base }: DraftPublish) {
  const body = JSON.stringify({ version, message, base });
  const unanswered = ": the publish may still go through, so ask GET /commit before trying again";
  const answer = await draftRequest(server, "/draft/publish", { timeoutMs: 300_000, body, unanswered });
  const { commit, previous } = isObject(answer) ? answer : {};
  if (!isCommit(commit) || !isCommit(previous)) {
    throw new ClientError("The server's answer is not a publish");
  }
  return { commit, previous } satisfies Published;
}
