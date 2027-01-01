import { Hono } from "hono";
import { expect, it, test, vi } from "vitest";

import { type SavedFailure, type StartRequest, wholeDocument } from "@quasit/api/internal";

import { failures } from "../../../src/api/saved/failures.js";
import { refuse } from "../../../src/api/saved/answer.js";
import { apiServer } from "../../support/api-workspace.js";
import { apiWorkspace, posted } from "../../support/saved/api.js";
import { requestText } from "../../support/saved/saving.js";
import { decisions } from "../../support/durable/decisions.js";
import { withPostgres } from "../../support/store/database.js";

const unserved = Object.entries(wholeDocument.paths).filter(([path]) => path.startsWith("/v2/"));
const posts = unserved.flatMap(([path, item]) => ("post" in item ? [path] : []));
const gets = unserved.flatMap(([path, item]) => ("get" in item ? [path] : []));

const save = JSON.parse(requestText({ edits: [{ op: "createTask", name: "one", source: "" }] })) as StartRequest;
const { installationId, restoreEpoch, requestId } = save;

/** A body for each operation that reads one. */
const bodies: Readonly<Record<string, object>> = {
  "/v2/workspace/read": { taskIds: [], caseIds: [], names: [] },
  "/v2/draft/saves": save,
  "/v2/activations": { requestId: "1.1.1.w.n", operation: "publication", reviewId: "r", message: "" },
  "/v2/checks/draft": { snapshotId: "d1" },
  "/v2/checks/test": {
    ...{ snapshotId: "d1", root: "t1" },
    ...{ may: { live: [], modelGrants: [] }, given: { input: {}, answers: [] } },
  },
  "/v2/receipts/lookup": { requestId },
  "/v2/runs": { installationId, restoreEpoch, requestId, start: { kind: "workflow", workflowId: "w1" } },
  "/v2/reviews": { requestId: "1.1.1.w.n", operation: "publication", caseIds: [] },
  "/v2/reviews/{reviewId}/examine": {},
  "/v2/reviews/{reviewId}/acknowledgements": { itemIds: [] },
};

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
  unknown_task: [422, "rejected", "unknown_task"],
  ownerless: [422, "rejected", "ownerless"],
  reserved_name: [422, "rejected", "reserved_name"],
  installation: [409, "conflict", "installation"],
  restoreEpoch: [409, "conflict", "restore_epoch"],
  conflict: [409, "conflict", "reused"],
  expired: [410, "expired"],
  unknown: [404, "not_found"],
  stale: [409, "conflict", "stale"],
  oneMatch: [409, "conflict", "not_one_match"],
  textBytes: [422, "rejected", "text_too_large"],
  selection_too_large: [422, "rejected", "selection_too_large"],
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
  start_changed: [503, "unavailable"],
  start_closed: [503, "unavailable"],
  start_busy: [409, "conflict", "workflow_busy"],
  start_full: [503, "busy"],
  changed_meanwhile: [503, "unavailable"],
  message_too_long: [400, "invalid", "message_too_long"],
  unknown_target: [404, "not_found", "unknown_target"],
  unknown_case: [404, "not_found", "unknown_case"],
  nothing_changed: [409, "conflict", "nothing_changed"],
  not_found: [404, "not_found"],
  unfinished: [409, "conflict", "unfinished"],
  unknown_item: [422, "rejected", "unknown_item"],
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

test("the server of today has none of the operations", async () => {
  const { port } = await apiServer();
  const origin = `http://127.0.0.1:${String(port)}`;
  const headers = { "Content-Type": "application/json" };
  const asked = [
    ...gets.map(path => fetch(origin + path)),
    ...posts.map(path => fetch(origin + path, { method: "POST", headers, body: JSON.stringify(bodies[path]) })),
  ];
  expect(asked.length).toBeGreaterThan(0);
  for (const response of await Promise.all(asked)) {
    expect([response.status, await response.json()]).toEqual([404, { code: "not_found" }]);
  }
});

withPostgres("the operations on the saved workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("refuses a caller, a media type and a missing right before it reads the body", async () => {
    const { appWith, services } = await apiWorkspace(url(), opening);
    const never = () => Promise.resolve(false);
    const { saving, reviewing, rules } = services;
    const without = appWith({
      mayRead: never,
      saving: { ...saving, maySave: never },
      reviewing: { ...reviewing, mayPublish: never },
      rules: { ...rules, mayCheck: never },
      mayStart: never,
    });
    for (const path of posts) {
      const text = [JSON.stringify(bodies[path])];
      expect([
        await posted(appWith(), path, text, { Host: "elsewhere.example.test" }),
        await posted(appWith(), path, text, { "Content-Type": "text/plain" }),
        await posted(without, path, text),
      ]).toEqual([
        { status: 403, body: { code: "forbidden" }, pulls: 0 },
        { status: 415, body: { code: "unsupported_media_type" }, pulls: 0 },
        { status: 403, body: { code: "forbidden" }, pulls: 0 },
      ]);
    }
    for (const path of gets) {
      expect((await without.request(path, { headers: { Host: "localhost" } })).status).toBe(403);
    }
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

  it("tells nothing of what was thrown, neither in an answer nor in a log", async () => {
    const { appWith, services } = await apiWorkspace(url(), opening);
    const fails = () => Promise.reject(new Error("fake secret s3cr3t in /home/someone/.config"));
    const yes = () => Promise.resolve(true);
    const app = appWith({
      installationId: "i1",
      saving: { ...services.saving, decide: fails, reads: { query: fails }, maySave: yes },
      reviewing: { ...services.reviewing, decide: fails, reads: { query: fails } },
      rules: { ...services.rules, mayCheck: yes },
      starting: { ...services.starting, transact: fails },
    });
    const written = [process.stdout, process.stderr].map(stream => vi.spyOn(stream, "write").mockReturnValue(true));
    const logged = (["log", "info", "warn", "error"] as const).map(level =>
      vi.spyOn(console, level).mockReturnValue(undefined),
    );
    const received: unknown[] = [];
    // One after another, since only so many bodies are read at once.
    for (const path of posts) {
      received.push((await posted(app, path, [JSON.stringify(bodies[path])])).body);
    }
    for (const path of gets) {
      received.push(await (await app.request(path, { headers: { Host: "localhost" } })).json());
    }
    const calls = [...written, ...logged].flatMap(spy => spy.mock.calls);
    vi.restoreAllMocks();
    expect(new Set(received.map(body => JSON.stringify(body)))).toEqual(
      new Set(['{"code":"unavailable"}', '{"code":"internal"}']),
    );
    expect(calls).toEqual([]);
  });
});
