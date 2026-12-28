import { expect, test } from "vitest";

import { apiDocument } from "@quasit/api";
import { runOrigins, runStatuses } from "@quasit/core";

import { apiApp, type ApiRoutes, type CommitSource } from "../../src/api/app.js";
import type { Pull } from "../../src/pull/answer.js";
import { checkedOperation } from "../../src/request/check.js";
import { documented, documentPath } from "../support/api-document.js";

/** The routes of the web page, which answer HTML and redirects, not the API's JSON. */
const page = ["GET /", "GET /ui", "GET /ui/*"];

/** The API's routes the document does not describe yet. */
const undocumented = [
  "DELETE /drafts/{name}",
  "DELETE /secrets/{name}",
  "GET /drafts",
  "GET /drafts/{name}",
  "POST /check",
  "POST /drafts/{name}/publish",
  "POST /files",
  "POST /pull",
  "POST /runs",
  "POST /tasks",
  "POST /workflows/{id}/run",
  "PUT /drafts/{name}",
];

/**
 * The app with every optional route on, and the secret store on unless `secretStore` is false. Nothing is called: only
 * the routes it registers are read.
 */
function everyRoute(secretStore = true) {
  const routes = {
    tasks: { overlaid: () => undefined },
    check: { overlays: true, save: "/workspace" },
    settings: { workflows: {}, secrets: secretStore ? {} : undefined },
    page: "/page",
    maxBytes: () => 1,
  } as unknown as ApiRoutes;
  const source = { repository: {}, commit: () => undefined, drafts: {}, publish: {} } as unknown as CommitSource;
  return apiApp(routes, () => true, {} as Pull, source);
}

test("the server's API routes are exactly the documented operations and the ones not documented yet", () => {
  const served = new Set(
    everyRoute()
      .routes.filter(({ method }) => method !== "ALL")
      .map(({ method, path }) => `${method} ${documentPath(path)}`),
  );
  const described = documented.map(({ method, path }) => `${method} ${path}`);
  expect(described.filter(route => undocumented.includes(route))).toEqual([]);
  expect([...served].filter(route => !page.includes(route)).sort()).toEqual([...described, ...undocumented].sort());
});

/**
 * The handlers a route registers, in order: the one `checked` made as the operation it checks, those ahead of it, such
 * as a body's size limit, as `before`, and the others as `handler`.
 */
function handlersOf(app: ReturnType<typeof everyRoute>, method: string, path: string) {
  const handlers = app.routes.filter(route => route.method === method && documentPath(route.path) === path);
  const named = handlers.map(({ handler }) => checkedOperation(handler) ?? "handler");
  const at = named.findIndex(name => name !== "handler");
  return named.map((name, index) => (index < at ? "before" : name));
}

test("every documented route checks its requests against its own operation once, right before its handler", () => {
  const app = everyRoute();
  const held = documented.map(({ method, path }) => [
    `${method} ${path}`,
    handlersOf(app, method, path).filter(name => name !== "before"),
  ]);
  expect(held).toEqual(
    documented.map(({ method, path, operation }) => [`${method} ${path}`, [operation.operationId, "handler"]]),
  );
});

test("every documented secret route is checked against its operation with the secret store off too", () => {
  const app = everyRoute(false);
  const secrets = documented.filter(({ path }) => path.startsWith("/secrets"));
  const held = secrets.map(({ method, path }) => [
    `${method} ${path}`,
    handlersOf(app, method, path).filter(name => name !== "before"),
  ]);
  expect(held).toEqual(
    secrets.map(({ method, path, operation }) => [`${method} ${path}`, [operation.operationId, "handler"]]),
  );
});

test("the document names exactly the run statuses and origins the engine knows", () => {
  const schemas = apiDocument.components?.schemas as { RunStatus: { enum: string[] }; RunOrigin: { enum: string[] } };
  expect([...schemas.RunStatus.enum].sort()).toEqual([...runStatuses].sort());
  expect([...schemas.RunOrigin.enum].sort()).toEqual([...runOrigins].sort());
});
