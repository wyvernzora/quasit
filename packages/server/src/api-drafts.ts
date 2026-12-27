import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { codes, QuasitError } from "@quasit/core";

import { checkMaxBytes } from "./api-check.js";
import { fail } from "./api-failure.js";
import { globalRequest } from "./api-runs.js";
import { draftName, draftRequest, nameRule } from "./draft-request.js";
import { type DraftsKeeper, maxDrafts } from "./drafts-keeper.js";
import { jsonBody } from "./run-request.js";
import type { LogEntry } from "./trigger-run.js";

/** The drafts' paths, each with the methods it answers. */
export const draftPaths: [string, string][] = [
  ["/drafts", "GET, HEAD"],
  ["/drafts/:name", "GET, HEAD, PUT, DELETE"],
  ["/drafts/:name/publish", "POST"],
];

/**
 * `/drafts` lists the drafts and `/drafts/<name>` reads, writes and deletes one, on a server that runs a commit. Without
 * `keeper`, as without `--publish`, each is refused as `publish_off` before a body is read. A write replaces the whole
 * draft, only when the version it names is the one stored, so a client never overwrites a write it has not read. A
 * store that cannot be read or written is `unavailable`, and each write is tracked, so shutdown waits for it before the
 * store closes. No answer or log entry quotes a file's text.
 */
export function draftsRoute(
  app: Hono,
  keeper: DraftsKeeper | undefined,
  commit: () => string | undefined,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
) {
  if (!keeper) {
    app.on(["GET", "PUT", "DELETE"], ["/drafts", "/drafts/:name"], c => fail(c, "publish_off"));
    return;
  }
  const unavailable = (c: Context) => fail(c, codes.unavailable);
  app.get("/drafts", async c => {
    const drafts = await keeper.list().catch(() => undefined);
    if (!drafts) return unavailable(c);
    const listed = drafts.map(({ name, version, base, createdAt, updatedAt, overlay }) => {
      return { name, version, base, createdAt, updatedAt, paths: listing(overlay) };
    });
    return c.json({ drafts: listed });
  });
  app.get("/drafts/:name", async c => {
    const name = c.req.param("name");
    if (!draftName(name)) return fail(c, "not_found");
    const draft = await keeper.read(name).then(
      found => found ?? "not_found",
      () => codes.unavailable,
    );
    return typeof draft === "string" ? fail(c, draft) : c.json({ name, ...draft });
  });
  const refused = (c: Context, code: string, reason: string) => {
    log({ level: "error", msg: "draft refused", code, reason });
    return code === codes.invalid ? c.json({ code, message: reason }, 400) : fail(c, code);
  };
  const limited = bodyLimit({ maxSize: checkMaxBytes, onError: c => fail(c, codes.limit) });
  app.put("/drafts/:name", globalRequest, limited, async c => {
    const name = c.req.param("name");
    if (!draftName(name)) return refused(c, codes.invalid, nameRule);
    let checked: ReturnType<typeof draftRequest>;
    try {
      checked = draftRequest(await jsonBody(c));
    } catch (error) {
      if (error instanceof QuasitError && error.code === codes.invalid) return refused(c, codes.invalid, error.message);
      throw error;
    }
    const base = commit();
    if (base === undefined) return unavailable(c);
    // A writer that resolved its draft against another commit than the deployed one resolved against the wrong files.
    if (checked.base !== undefined && checked.base !== base)
      return refused(c, "stale", "The base is not the deployed commit");
    const writing = keeper.write(name, checked.version, checked.overlay, base, checked.base !== undefined);
    track(writing.then(settled, settled));
    const written = await writing.catch(() => codes.unavailable);
    if (written === codes.unavailable) return unavailable(c);
    if (written === "conflict") return refused(c, "conflict", "The version is not the one stored");
    if (written === "limit") return refused(c, codes.limit, `At most ${String(maxDrafts)} drafts are kept`);
    log({ level: "info", msg: "draft stored", name, version: written.version });
    const { version, createdAt, updatedAt } = written;
    return c.json({ name, version, base: written.base, createdAt, updatedAt });
  });
  app.delete("/drafts/:name", async c => {
    const name = c.req.param("name");
    if (!draftName(name)) return fail(c, "not_found");
    const deleting = keeper.delete(name);
    track(deleting.then(settled, settled));
    const deleted = await deleting.catch(() => undefined);
    if (deleted === undefined) return unavailable(c);
    if (!deleted) return fail(c, "not_found");
    log({ level: "info", msg: "draft deleted", name });
    return c.json({});
  });
}

const settled = () => undefined;

/** The paths an overlay names, sorted. */
const listing = (overlay: object) => Object.keys(overlay).sort();
