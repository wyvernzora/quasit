import type { Context, Hono } from "hono";

import type {
  CheckDraftRequest,
  DraftCheck,
  SelectionChecked,
  SelectionScope,
  TestCheckRequest,
} from "@quasit/api/internal";
import type { JsonObject } from "@quasit/core";

import type { AskedTest } from "../../saved/admit/asked.js";
import { namesNothingTwice } from "../../saved/admit/asked-form.js";
import type { SelectionResult } from "../../saved/check/selection/checks.js";
import type { CheckSelection } from "../../saved/check/selection/decisions.js";
import { isExact } from "../../saved/commands/parse.js";
import { headsAndCheck } from "../../store/saved/draft/check.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { readFeedback } from "../../store/saved/validation/feedback.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures } from "./failures.js";
import { wireReport } from "./report.js";
import { bodyOf, FormRefusal } from "./request.js";
import { wireCheck } from "./saves.js";
import type { SavedServices } from "./services.js";
import { isCurrentCheck } from "./workspace.js";

/** What is pending is read first, so that a check that ends meanwhile is told of twice and not left out. */
async function draftCheckNow(services: SavedServices): Promise<DraftCheck> {
  const { reads } = services.saving;
  const { heads, check: pending } = await headsAndCheck(reads);
  const last = await readFeedback(reads);
  return {
    heads: wireHeads(heads),
    ...(pending && { pending: wireCheck(pending) }),
    ...(last && {
      last: {
        scope: wireCheck(last),
        isCurrent: await isCurrentCheck(services, heads, last),
        report: wireReport(last.report),
      },
    }),
  };
}

export function draftCheckRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/draft/check";
  app.get(path, allowed(services, services.mayRead), async c => answer(c, await draftCheckNow(services)));
  return [path, "GET, HEAD"];
}

function wireScope(scope: CheckSelection["scope"]): SelectionScope {
  if (scope.kind === "review") {
    return { isWhole: true };
  }
  const { root, given } = scope;
  return { isWhole: false, root, ...("caseId" in given && { caseId: given.caseId }) };
}

/** What a review needs of a whole check is asked for by the review, so only a test is told what its start names. */
function checkedAnswer(
  { kind }: CheckSelection["scope"],
  told: Pick<SelectionChecked, "heads" | "snapshotId" | "scope">,
  { state, report, validation }: Extract<SelectionResult, { readonly state: "checked" }>,
): SelectionChecked {
  return {
    ...{ state, ...told, report: wireReport(report) },
    ...(kind === "test" &&
      validation && { validation: { validationId: validation.validationId, expiresAt: validation.expiresAt } }),
  };
}

/** Has a selection checked, and tells what it was of whatever came of it. */
async function checked(c: Context<Asking>, services: SavedServices, selected: Omit<CheckSelection, "actor">) {
  const { saving, checks } = services;
  const result = await checks.check({ actor: c.var.principal, ...selected }, c.req.raw.signal);
  const heads = wireHeads(await readHeads(saving.reads));
  const told = { heads, snapshotId: selected.snapshotId, scope: wireScope(selected.scope) };
  switch (result.state) {
    case "checked":
      return answer(c, checkedAnswer(selected.scope, told, result));
    case "stale":
      return refuse(c, { ...failures.stale, heads });
    case "refused":
      return refuse(c, failures[result.reason]);
    case "expired":
      return refuse(c, failures.check_timeout);
    case "busy":
      return refuse(c, failures.check_busy);
    case "unavailable":
      return refuse(c, {
        ...failures[`check_${result.reason ?? "failed"}`],
        ...(result.reason === "context_changed" && { heads }),
      });
  }
}

const draftRequest = bodyOf<CheckDraftRequest>("CheckDraftRequest");

export function checkDraftRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/checks/draft";
  app.post(path, allowed(services, services.rules.mayCheck), async c => {
    const { snapshotId } = await draftRequest(services.reader, c);
    return checked(c, services, { snapshotId, scope: { kind: "review" } });
  });
  return [path, "POST"];
}

const testRequest = bodyOf<TestCheckRequest & AskedTest>("TestCheckRequest", namesNothingTwice);

export function checkTestRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/checks/test";
  app.post(path, allowed(services, services.rules.mayCheck), async c => {
    const { snapshotId, root, may, given } = await testRequest(services.reader, c);
    if (!isExact({ may, given } as unknown as JsonObject)) {
      throw new FormRefusal("inexact_number");
    }
    return checked(c, services, { snapshotId, scope: { kind: "test", root, may, given } });
  });
  return [path, "POST"];
}
