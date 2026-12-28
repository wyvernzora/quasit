import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes, QuasitError } from "@quasit/core";

import { checkMaxBytes } from "../check/route.js";
import { fail } from "../api/failure.js";
import { globalRequest } from "../runs/route.js";
import { jsonBody } from "../runs/request.js";
import { busyCode, busyReason } from "../deployment/lock.js";
import type { LogEntry } from "../triggers/run.js";

import { draftRequest } from "./request.js";
import type { DraftKeeper, StoredDraft } from "./keeper.js";

/** The draft's paths, each with the methods it answers. */
export const draftPaths: [string, string][] = [
  ["/draft", "GET, HEAD, PUT, DELETE"],
  ["/draft/publish", "POST"],
];

/** Why the route refused a write, by its code. */
const reasons: Readonly<Record<string, string>> = {
  conflict: "The version is not the one stored",
  stale: "The base is not the deployed commit",
  [busyCode]: busyReason,
};

interface DraftRouteHost {
  readonly keeper: DraftKeeper;
  readonly log: (entry: LogEntry) => void;
  readonly track: (work: Promise<void>) => void;
}

/**
 * `/draft` reads, writes and reverts the one draft of a server that runs a commit. Without `keeper`, as without
 * `--publish`, each is refused as `publish_off` before a body is read. A write replaces the draft's whole file set,
 * only when the version it names is the one stored, so a client never overwrites a write it has not read. A store that
 * cannot be read or written is `unavailable`, and each write is tracked, so shutdown waits for it before the store
 * closes. No answer or log entry quotes a file's text.
 */
export function draftRoute(
  app: Hono,
  keeper: DraftKeeper | undefined,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  if (!keeper) {
    app.on(["GET", "PUT", "DELETE"], "/draft", c => fail(c, "publish_off"));
    return;
  }
  const host = { keeper, log, track };
  app.get("/draft", async c => {
    const draft = await keeper.read().catch(() => undefined);
    return draft ? c.json(draft) : fail(c, codes.unavailable);
  });
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/draft", globalRequest, limited, c => writeDraft(c, host));
  app.delete("/draft", c => stored(c, host, keeper.revert(), "draft reverted"));
}

/** Write the draft the body asks for, or refuse a body that breaks a rule as `invalid` with the rule. */
async function writeDraft(c: Context, host: DraftRouteHost) {
  let request: ReturnType<typeof draftRequest>;
  try {
    request = draftRequest(await jsonBody(c));
  } catch (error) {
    if (!(error instanceof QuasitError) || error.code !== codes.invalid) {
      throw error;
    }
    host.log({ level: "error", msg: "draft refused", code: codes.invalid, reason: error.message });
    return c.json({ code: codes.invalid, message: error.message }, 400);
  }
  return stored(c, host, host.keeper.write(request), "draft stored");
}

/** Answer the draft `storing` stores with its version and base, logged as `msg`, or the code it was refused with. */
async function stored(c: Context, host: DraftRouteHost, storing: Promise<StoredDraft | string>, msg: string) {
  host.track(storing.then(settled, settled));
  const written = await storing.catch(() => codes.unavailable);
  if (typeof written !== "string") {
    host.log({ level: "info", msg, version: written.version });
    return c.json({ version: written.version, base: written.base });
  }
  const reason = reasons[written];
  if (reason !== undefined) {
    host.log({ level: "error", msg: "draft refused", code: written, reason });
  }
  return fail(c, written);
}

const settled = () => undefined;
