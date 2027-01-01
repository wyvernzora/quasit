import { Hono } from "hono";

import { fail } from "../failure.js";
import { apiGuard } from "../guard.js";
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

/**
 * The operations on saved tasks that the document marks as internal, behind the same checks as those that are served.
 * An answer quotes nothing of what was thrown, and neither does the log.
 */
export function savedApi(services: SavedServices) {
  const app = new Hono();
  app.use(apiGuard(services.ready), toldFaults(services.log));
  const paths = [
    ...[
      ...[workspaceRoutes, selectionRoutes, activationRoutes, saveRoutes],
      ...[draftCheckRoutes, checkDraftRoutes, checkTestRoutes, runRoutes, receiptRoutes],
      ...[taskChangeRoutes, sourceRoutes, toolRoutes],
    ].map(routes => routes(app, services)),
    ...reviewRoutes(app, services),
    ...settingsRoutes(app, services),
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
  return app;
}
