import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { serveStatic } from "@hono/node-server/serve-static";
import type { Env, Hono, MiddlewareHandler } from "hono";

/**
 * The directory of the built web page, found through the web package's manifest, or undefined when the page has not
 * been built, which leaves the server without it.
 */
export function pageDirectory(): string | undefined {
  try {
    const manifest = createRequire(import.meta.url).resolve("@quasit/web/package.json");
    const page = join(dirname(manifest), "dist", "page");
    return existsSync(join(page, "index.html")) ? page : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The page loads and runs only its own files. Styles alone may also be inline, because the editor creates its style
 * sheets at run time as `<style>` elements. The page never builds markup from untrusted text, so no style can be
 * injected through them.
 */
const policy = "default-src 'self'; style-src 'self' 'unsafe-inline'";

/**
 * Serve the built page at `/ui/`, behind the same checks as the API, and redirect `/` to it. Its files are static and
 * never cached, so a rebuilt page is the one loaded. Without a build, `/ui/` is not found like any other path.
 */
export function pageRoute<E extends Env>(app: Hono<E>, directory: string | undefined) {
  const headers: MiddlewareHandler = async (c, next) => {
    c.header("Content-Security-Policy", policy);
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  };
  app.get("/", headers, c => c.redirect("/ui/"));
  app.get("/ui", headers, c => c.redirect("/ui/"));
  if (directory === undefined) {
    return;
  }
  app.get("/ui/*", headers, serveStatic({ root: directory, rewriteRequestPath: path => path.slice("/ui".length) }));
}
