import { Hono } from "hono";
import { expect, it, test, vi } from "vitest";

import { apiDocument } from "@quasit/api";
import type { SavedFailure, StartRequest } from "@quasit/api/internal";

import { failures } from "../../../src/api/saved/failures.js";
import { refuse } from "../../../src/api/saved/answer.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { answered, apiWorkspace, posted, watchedLogs } from "../../support/saved/api.js";
import { operationText } from "../../support/saved/operating.js";
import { token } from "../../support/saved/operations.js";
import { byIds } from "../../support/saved/by-name.js";
import { requestText } from "../../support/saved/saving.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";

const operations = Object.entries(apiDocument.paths).filter(([path]) => path.startsWith("/v2/"));
const posts = operations.flatMap(([path, item]) => ("post" in item ? [path] : []));
const gets = operations.flatMap(([path, item]) => ("get" in item ? [path] : []));

const save = JSON.parse(requestText({ edits: byIds([{ op: "createTask", name: "one", source: "" }]) })) as StartRequest;
const { installationId, restoreEpoch, requestId } = save;

const stream = {
  ...{ automationId: "w1", sourceId: "t1", account: "a", destination: "d" },
  ...{ sourceClosureDigest: "s", format: "f", contract: "c", settingsDigest: "e" },
};
const observed = { live: "a1", actionGeneration: "1", cursorRevision: "1", savedStream: stream, currentStream: stream };

/** A body for each operation that reads one. */
const bodies: Readonly<Record<string, object>> = {
  "/v2/workspace/read": { taskIds: [], caseIds: [] },
  "/v2/draft/saves": save,
  "/v2/activations": { requestId: "1.1.1.w.n", operation: "publication", reviewId: "r", message: "" },
  "/v2/checks/draft": { snapshotId: "d1" },
  "/v2/checks/test": {
    ...{ snapshotId: "d1", root: "t1" },
    ...{ may: { live: [], modelGrants: [] }, given: { input: {}, answers: [] } },
  },
  "/v2/receipts/lookup": { requestId },
  "/v2/runs": { installationId, restoreEpoch, requestId, start: { kind: "automation", automationId: "w1" } },
  "/v2/runs/{runId}/cancel": {},
  "/v2/automations/{automationId}/poll": { requestId, actionGeneration: "1" },
  "/v2/polls/{decisionId}/stop": {},
  "/v2/reviews": { requestId: "1.1.1.w.n", operation: "publication", caseIds: [] },
  "/v2/reviews/{reviewId}/examine": {},
  "/v2/reviews/{reviewId}/acknowledgements": { itemIds: [] },
  "/v2/notices/dismiss": { requestId, failure: { kind: "run", subject: "r1", episode: "1" }, reason: "known" },
  "/v2/automations/{automationId}/cursor": { requestId, choice: "clear", observed },
  "/v2/providers/{providerId}/sign-in": {},
  "/v2/providers/{providerId}/sign-in/stop": {},
  "/v2/providers/{providerId}/sign-out": {},
  "/v2/settings/changes": JSON.parse(operationText({ changes: [token] })) as object,
};

const never = () => Promise.resolve(false);
type Without = (services: SavedServices) => Partial<SavedServices>;
const noReading: Without = () => ({ mayRead: never });
const noSaving: Without = ({ saving }) => ({ saving: { ...saving, maySave: never } });
const noPublishing: Without = ({ reviewing }) => ({ reviewing: { ...reviewing, mayPublish: never } });
const noChecking: Without = ({ rules, reviewing }) => ({
  rules: { ...rules, mayCheck: never },
  reviewing: { ...reviewing, rules: { ...reviewing.rules, mayCheck: never } },
});
const noOperating: Without = ({ operating }) => ({ operating: { ...operating, mayOperate: never } });
const noStarting: Without = () => ({ mayStart: never });
const noStopping: Without = () => ({ mayStop: never });
const noCommand: Without = services => ({
  ...{ ...noSaving(services), ...noPublishing(services), ...noOperating(services), ...noStarting(services) },
});

/** Each right without which an operation is refused, whatever other rights the caller has. */
const rights: readonly [method: "GET" | "POST", path: string, without: Without][] = [
  ["GET", "/v2/workspace", noReading],
  ["POST", "/v2/workspace/read", noReading],
  ["GET", "/v2/activations", noReading],
  ["POST", "/v2/activations", noPublishing],
  ["GET", "/v2/tasks/{taskId}/history", noReading],
  ["POST", "/v2/draft/saves", noSaving],
  ["GET", "/v2/draft/check", noReading],
  ["POST", "/v2/checks/draft", noChecking],
  ["POST", "/v2/checks/test", noChecking],
  ["POST", "/v2/reviews", noPublishing],
  ["POST", "/v2/reviews/{reviewId}/examine", noPublishing],
  ["POST", "/v2/reviews/{reviewId}/examine", noChecking],
  ["POST", "/v2/reviews/{reviewId}/acknowledgements", noPublishing],
  ["GET", "/v2/tools", noReading],
  ["GET", "/v2/settings", noOperating],
  ["POST", "/v2/settings/changes", noOperating],
  ["GET", "/v2/providers", noOperating],
  ["POST", "/v2/providers/{providerId}/sign-in", noOperating],
  ["POST", "/v2/providers/{providerId}/sign-in/stop", noOperating],
  ["POST", "/v2/providers/{providerId}/sign-out", noOperating],
  ["POST", "/v2/runs", noStarting],
  ["GET", "/v2/runs", noReading],
  ["GET", "/v2/runs/stats", noReading],
  ["GET", "/v2/runs/tokens", noReading],
  ["GET", "/v2/runs/{runId}", noReading],
  ["GET", "/v2/runs/{runId}/source/{taskId}", noReading],
  ["GET", "/v2/notices", noReading],
  ["POST", "/v2/notices/dismiss", noOperating],
  ["POST", "/v2/notices/dismiss", noReading],
  ["GET", "/v2/runs/{runId}/test-result", noReading],
  ["POST", "/v2/runs/{runId}/cancel", noStopping],
  ["POST", "/v2/runs/{runId}/cancel", noReading],
  ["POST", "/v2/automations/{automationId}/poll", noStarting],
  ["GET", "/v2/polls/{decisionId}", noReading],
  ["POST", "/v2/polls/{decisionId}/stop", noStopping],
  ["POST", "/v2/polls/{decisionId}/stop", noReading],
  ["POST", "/v2/receipts/lookup", noCommand],
  ["GET", "/v2/automations/state", noReading],
  ["POST", "/v2/automations/{automationId}/cursor", noOperating],
  ["POST", "/v2/automations/{automationId}/cursor", noReading],
];

/** What a caller gets for each reason of a service. */
const answers: Record<keyof typeof failures, [status: number, code: string, reason?: string]> = {
  too_large: [413, "limit", "too_large"],
  too_deep: [413, "limit", "too_deep"],
  too_many_values: [413, "limit", "too_many_values"],
  repeated_name: [400, "invalid", "repeated_name"],
  malformed: [400, "invalid", "malformed"],
  unsupported_encoding: [415, "unsupported_media_type"],
  aborted: [400, "invalid", "aborted"],
  busy: [503, "busy"],
  unauthorized: [403, "forbidden"],
  duplicate: [400, "invalid", "duplicate"],
  contradictory: [400, "invalid", "contradictory"],
  unlisted: [400, "invalid", "unlisted"],
  unconfirmed: [400, "invalid", "unconfirmed"],
  inexact_number: [400, "invalid", "inexact_number"],
  invalid: [400, "invalid", "malformed"],
  used_id: [422, "rejected", "used_id"],
  unknown_task: [422, "rejected", "unknown_task"],
  unknown_set: [422, "rejected", "unknown_set"],
  set_not_empty: [422, "rejected", "set_not_empty"],
  ownerless: [422, "rejected", "ownerless"],
  installation: [409, "conflict", "installation"],
  restoreEpoch: [409, "conflict", "restore_epoch"],
  conflict: [409, "conflict", "reused"],
  expired: [410, "expired"],
  unknown: [404, "not_found"],
  stale: [409, "conflict", "stale"],
  oneMatch: [409, "conflict", "not_one_match"],
  textBytes: [422, "rejected", "text_too_large"],
  selection_too_large: [422, "rejected", "selection_too_large"],
  too_many_runs: [422, "rejected", "too_many_runs"],
  "unknown member": [404, "not_found"],
  check_busy: [503, "busy"],
  check_timeout: [504, "timeout"],
  check_unsupported_abi: [503, "unavailable"],
  check_failed: [503, "unavailable"],
  check_out_of_memory: [503, "unavailable"],
  check_exited: [503, "unavailable"],
  check_malformed_answer: [503, "unavailable"],
  check_closed: [503, "unavailable"],
  check_context_changed: [409, "conflict", "stale"],
  check_record_too_large: [422, "rejected", "selection_too_large"],
  check_selection_too_large: [422, "rejected", "selection_too_large"],
  check_report_too_large: [422, "rejected", "report_too_large"],
  check_damaged_record: [500, "internal"],
  run_denied: [404, "not_found"],
  run_missing_status: [404, "not_found"],
  run_wrong_scope: [404, "not_found"],
  run_busy: [503, "busy"],
  run_unavailable: [503, "unavailable"],
  run_damaged: [500, "internal", "damaged_run"],
  start_changed: [503, "unavailable"],
  start_closed: [503, "unavailable"],
  start_busy: [409, "conflict", "automation_busy"],
  start_full: [503, "busy"],
  poll_unknown: [404, "not_found"],
  poll_stale: [409, "conflict", "stale"],
  poll_disabled: [409, "conflict", "automation_unavailable"],
  poll_unavailable: [409, "conflict", "automation_unavailable"],
  poll_busy: [409, "conflict", "automation_busy"],
  poll_unconfirmed: [409, "conflict", "cursor_unconfirmed"],
  poll_stopped: [503, "unavailable"],
  changed_meanwhile: [503, "unavailable"],
  message_too_long: [400, "invalid", "message_too_long"],
  unknown_target: [404, "not_found", "unknown_target"],
  unknown_case: [404, "not_found", "unknown_case"],
  nothing_changed: [409, "conflict", "nothing_changed"],
  not_found: [404, "not_found"],
  unfinished: [409, "conflict", "unfinished"],
  unknown_item: [422, "rejected", "unknown_item"],
  unproven: [422, "rejected", "unproven"],
  clear_required: [422, "rejected", "clear_required"],
  unattested: [422, "rejected", "unattested"],
  secret_name: [400, "invalid", "secret_name"],
  secret_value: [400, "invalid", "secret_value"],
};

test("each reason of a service has its status and its body", async () => {
  const app = new Hono().get("/:reason", c => refuse(c, failures[c.req.param("reason") as keyof typeof failures]));
  for (const [name, [status, code, reason]] of Object.entries(answers)) {
    const response = await app.request(`/${name}`);
    const { pointer, ...body } = (await response.json()) as SavedFailure;
    expect([name, response.status, body]).toEqual([name, status, { code, ...(reason && { reason }) }]);
    expect(pointer).toBe(name === "invalid" ? "/requestId" : undefined);
  }
});

withPostgres("the operations on the saved workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("refuses a media type and a missing right before it reads the body", async () => {
    const { appWith, services } = await apiWorkspace(url(), opening);
    expect([...new Set(rights.map(([method, path]) => `${method} ${path}`))].sort()).toEqual(
      [...gets.map(path => "GET " + path), ...posts.map(path => "POST " + path)].sort(),
    );
    for (const path of posts) {
      const text = [JSON.stringify(bodies[path])];
      expect(await posted(appWith(), path, text, "text/plain")).toEqual({
        ...{ status: 415, body: { code: "unsupported_media_type" }, pulls: 0 },
      });
    }
    for (const [method, path, without] of rights) {
      const app = appWith(without(services));
      const told =
        method === "GET"
          ? { status: (await answered(app, path)).status, pulls: 0 }
          : await posted(app, path, [JSON.stringify(bodies[path])]);
      expect([method, path, without.name, told]).toMatchObject([
        ...[method, path, without.name],
        { status: 403, pulls: 0 },
      ]);
    }
  });

  it("caches nothing, and names the methods of a path that is asked for with another one", async () => {
    const { appWith } = await apiWorkspace(url(), opening);
    const app = appWith();
    const told = await Promise.all([
      answered(app, "/v2/workspace"),
      answered(app, "/v2/workspace", { method: "DELETE" }),
      answered(app, "/v2/nothing"),
    ]);
    expect(told.map(({ status, headers }) => [status, headers.get("cache-control"), headers.get("allow")])).toEqual([
      [200, "no-store", null],
      [405, "no-store", "GET, HEAD"],
      [404, "no-store", null],
    ]);
  });

  it("refuses a caller who loses the right while the request is carried out", async () => {
    const { appWith } = await apiWorkspace(url(), opening);
    const mayRead = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const path = "/v2/workspace/read";
    expect(await posted(appWith({ mayRead }), path, [JSON.stringify(bodies[path])])).toEqual({
      ...{ status: 403, body: { code: "forbidden" } },
      pulls: expect.toSatisfy((pulls: number) => pulls > 0) as number,
    });
  });

  it("tells the log of each of its own faults, and nobody what was thrown", async () => {
    const { appWith, services } = await apiWorkspace(url(), opening);
    const fails = () => Promise.reject(new Error("fake secret s3cr3t in /home/someone/.config"));
    const yes = () => Promise.resolve(true);
    const told: unknown[] = [];
    const app = appWith({
      installationId: "i1",
      log: entry => told.push(entry),
      saving: { ...services.saving, decide: fails, reads: { query: fails }, maySave: yes },
      reviewing: { ...services.reviewing, decide: fails, reads: { query: fails } },
      operating: { ...services.operating, decide: fails, reads: { query: fails } },
      rules: { ...services.rules, mayCheck: yes },
      starting: { ...services.starting, transact: fails },
      readView: fails,
      providers: [
        { id: "{providerId}", name: "", signIn: { status: fails, begin: fails, stop: fails, signOut: fails } },
      ],
    });
    const endLogs = watchedLogs();
    const received: { readonly code: string }[] = [];
    // One after another, since only so many bodies are read at once.
    for (const path of posts) {
      received.push((await posted(app, path, [JSON.stringify(bodies[path])])).body as SavedFailure);
    }
    for (const path of gets) {
      received.push((await (await answered(app, path)).json()) as SavedFailure);
    }
    const written = endLogs();
    expect(new Set(received.map(body => JSON.stringify(body)))).toEqual(
      new Set(['{"code":"unavailable"}', '{"code":"internal"}']),
    );
    expect(written).toEqual([]);
    const asked = [...posts.map(path => ["POST", path]), ...gets.map(path => ["GET", path])];
    expect(told).toEqual(
      asked.map(([method, path = ""], index) => ({
        ...{ level: "error", msg: "request failed", method, code: received[index]?.code },
        route: path.replace(/{(\w+)}/g, ":$1"),
      })),
    );
    told.length = 0;
    await posted(app, "/v2/workspace/read", ["{"]);
    expect(told).toEqual([]);
  });
});
