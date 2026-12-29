import * as api from "@quasit/api";

import { ClientError, isObject, serverSender } from "../server/request.js";

import { explained } from "./refusal.js";

const isCommit = (value: unknown): value is string =>
  typeof value === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

export interface Push {
  readonly overlay: api.Overlay;
  readonly message: string;
  readonly base: string;
}

/**
 * Push `overlay` with `message` directly onto `base`, the commit the overlay was computed against, in one publish that
 * the server refuses once it runs another commit or while its draft holds files, so the push never stores or replaces
 * a draft. It waits five minutes at most, since the server checks the whole workspace.
 */
export async function pushChanges(server: string, { overlay, message, base }: Push) {
  let answer: unknown;
  try {
    answer = await api.publishDraft({ overlay, message, base }, { via: serverSender(server, { timeoutMs: 300_000 }) });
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
  return { commit, previous } satisfies api.PublishDraft200;
}
