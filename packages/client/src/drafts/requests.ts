import { ClientError, isObject, requestServer, type ServerRequest } from "../server/request.js";

import { explained } from "./refusal.js";

const isCommit = (value: unknown): value is string =>
  typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

/** A version the server gives a draft: a whole number above 0, since 0 asks for a new draft. */
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

interface DraftRequest extends Omit<ServerRequest, "expected"> {
  readonly missing?: boolean;
  readonly unanswered?: string;
  readonly stale?: string;
}

type DraftFailureLines = Required<Pick<DraftRequest, "method" | "unanswered" | "stale">>;

/**
 * One request to a draft's route, with a refusal explained. A 404 resolves with undefined when `missing` allows it,
 * `unanswered` is added to the line of a request that got no complete answer, and `stale` replaces the line of a `409`
 * `stale`.
 */
async function draftRequest(server: string, path: string, request: DraftRequest) {
  const { timeoutMs, body, method = "POST", missing = false, unanswered = "", stale = "" } = request;
  try {
    return await requestServer(server, path, { timeoutMs, body, method });
  } catch (error) {
    if (!(error instanceof ClientError)) {
      throw error;
    }
    if (missing && error.refusal?.status === 404) {
      return undefined;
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

/** The version of the draft `name`, or 0 when there is none, which is the version a write that creates it names. */
export async function draftVersion(server: string, name: string) {
  const answer = await draftRequest(server, "/drafts/" + name, { timeoutMs: 30_000, method: "GET", missing: true });
  if (answer === undefined) {
    return 0;
  }
  if (!isObject(answer) || !isVersion(answer.version)) {
    throw new ClientError("The server's answer is not a stored draft");
  }
  return answer.version;
}

export interface DraftWrite {
  readonly name: string;
  readonly version: number;
  readonly overlay: object;
  readonly base: string;
}

/**
 * Replace the draft `name` at `version` with `overlay` on `base`, the commit the overlay was computed against, in one
 * write that the server refuses unless `base` is the commit it runs, and resolve with the draft's new version.
 */
export async function writeDraft(server: string, { name, version, overlay, base }: DraftWrite) {
  const body = JSON.stringify({ version, overlay, base });
  const stale = `The server moved from ${base.slice(0, 12)} while the changes were sent, so nothing was published: fetch its commit, move the checkout onto it, then try again`;
  const answer = await draftRequest(server, "/drafts/" + name, { timeoutMs: 30_000, body, method: "PUT", stale });
  if (!isObject(answer) || !isVersion(answer.version) || !isCommit(answer.base)) {
    throw new ClientError("The server's answer is not a stored draft");
  }
  return answer.version;
}

/** The answer of a publish: the commit deployed now, the one before and the draft's name. */
export interface Published {
  readonly commit: string;
  readonly previous: string;
  readonly draft: string;
}

export interface DraftPublish {
  readonly name: string;
  readonly version: number;
  readonly message: string;
  readonly base: string;
}

/**
 * Publish `version` of the draft `name` with `message` directly on `base`, which the server refuses once it runs
 * another commit, waiting five minutes at most: a publish waits its turn behind pulls and other publishes and then
 * checks the whole workspace.
 */
export async function publishDraft(server: string, { name, version, message, base }: DraftPublish) {
  const body = JSON.stringify({ version, message, base });
  const unanswered = ": the publish may still go through, so ask GET /commit before trying again";
  const answer = await draftRequest(server, `/drafts/${name}/publish`, { timeoutMs: 300_000, body, unanswered });
  const { commit, previous, draft } = isObject(answer) ? answer : {};
  if (!isCommit(commit) || !isCommit(previous) || typeof draft !== "string") {
    throw new ClientError("The server's answer is not a publish");
  }
  return { commit, previous, draft } satisfies Published;
}
