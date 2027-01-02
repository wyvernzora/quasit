import { type Context, Hono } from "hono";

import { fail } from "../failure.js";
import { apiGuard, type Asking } from "../guard.js";
import { refuseOtherMethods } from "../methods.js";

import { activationRoutes } from "./activations.js";
import { refuse } from "./answer.js";
import { checkDraftRoutes, checkTestRoutes, draftCheckRoutes } from "./checks.js";
import { failureOf } from "./failures.js";
import { cursorRoutes } from "./cursor.js";
import { toldFaults } from "./faults.js";
import { figureRoutes } from "./figures.js";
import { noticeRoutes } from "./notices.js";
import { pollRoutes } from "./polls.js";
import { providerRoutes } from "./providers.js";
import { receiptRoutes } from "./receipts.js";
import { reviewRoutes } from "./reviews.js";
import { oneRunRoutes } from "./run.js";
import { runRoutes } from "./runs.js";
import { saveRoutes } from "./saves.js";
import { selectionRoutes } from "./selection.js";
import type { SavedServices } from "./services.js";
import { settingsRoutes } from "./settings.js";
import { sourceRoutes } from "./source.js";
import { taskChangeRoutes } from "./task-changes.js";
import { testResultRoutes } from "./test-result.js";
import { workflowRoutes } from "./workflows.js";
import { toolRoutes } from "./tools.js";
import { workspaceRoutes } from "./workspace.js";

/** Answers a request of this principal, whom the caller has made sure of. */
export interface SavedApi {
  readonly fetch: (request: Request, principal: string) => Response | Promise<Response>;
}

/** The context of a request, with what the app is given beside it. */
type Given = Context<{ Bindings: { readonly principal: string } }>;

/**
 * The operations on saved tasks that the document marks as internal, behind the same checks as those that are served,
 * but for who asks. An answer quotes nothing of what was thrown, and neither does the log.
 */
export function savedApi(services: SavedServices): SavedApi {
  const app = new Hono<Asking>();
  const given = (c: Given) => c.env;
  app.use(apiGuard(services.ready, given), toldFaults(services.log));
  const paths = [
    ...[
      ...[workspaceRoutes, selectionRoutes, activationRoutes, saveRoutes],
      ...[draftCheckRoutes, checkDraftRoutes, checkTestRoutes, runRoutes, receiptRoutes],
      ...[taskChangeRoutes, sourceRoutes, toolRoutes],
    ].map(routes => routes(app, services)),
    ...reviewRoutes(app, services),
    ...settingsRoutes(app, services),
    ...providerRoutes(app, services),
    ...figureRoutes(app, services),
    ...oneRunRoutes(app, services),
    ...noticeRoutes(app, services),
    testResultRoutes(app, services),
    ...pollRoutes(app, services),
    ...workflowRoutes(app, services),
    ...cursorRoutes(app, services),
  ];
  refuseOtherMethods(app, paths);
  app.notFound(c => fail(c, "not_found"));
  app.onError((error, c) => refuse(c, failureOf(error)));
  return { fetch: (request, principal) => app.fetch(request, { principal }) };
}
