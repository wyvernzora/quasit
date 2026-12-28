import { ClientError, isObject, requestServer } from "../server/request.js";

import { explained } from "./refusal.js";

const isCommit = (value: unknown): value is string =>
  typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

/** The answer of a publish: the commit deployed now and the one before. */
export interface Published {
  readonly commit: string;
  readonly previous: string;
}

export interface Push {
  readonly overlay: object;
  readonly message: string;
  readonly base: string;
}

/**
 * Push `overlay` with `message` directly onto `base`, the commit the overlay was computed against, in one publish that
 * the server refuses once it runs another commit or while its draft holds files, so the push never stores or replaces
 * a draft. It waits five minutes at most, since the server checks the whole workspace.
 */
export async function pushChanges(server: string, { overlay, message, base }: Push) {
  const body = JSON.stringify({ overlay, message, base });
  let answer: unknown;
  try {
    answer = await requestServer(server, "/draft/publish", { timeoutMs: 300_000, body, method: "POST" });
  } catch (error) {
    if (error instanceof ClientError && !error.refusal) {
      throw new ClientError(
        error.message + ": the publish may still go through, so ask GET /commit before trying again",
      );
    }
    throw explained(error);
  }
  const { commit, previous } = isObject(answer) ? answer : {};
  if (!isCommit(commit) || !isCommit(previous)) {
    throw new ClientError("The server's answer is not a publish");
  }
  return { commit, previous } satisfies Published;
}
