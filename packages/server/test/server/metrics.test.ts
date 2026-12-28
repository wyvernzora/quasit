import { expect, onTestFinished, test, vi } from "vitest";

import type { Execution, TaskDriver } from "@quasit/core";
import type { InferenceDriver } from "@quasit/driver-inference";
import { openServer } from "@quasit/server";

import { call, settledRun } from "../support/api-workspace.js";
import { notifying } from "../support/failure-workspace.js";
import { labelValues, sample, scrape, scrapeUntil } from "../support/metrics-workspace.js";
import { echo, fakeInference, inference, serverWorkspace, settingsOption } from "../support/server-workspace.js";

const failing = {
  "tasks/fail/task.yaml":
    "description: Always fail\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
  "tasks/fail/task.ts": 'export default () => { throw new Error("planted-failure-message"); };\n',
};

const small = {
  "tasks/small/task.yaml":
    "description: Take a small input\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\nlimits: { maxBytes: 16 }\n",
  "tasks/small/task.ts": "export default () => ({});\n",
};

type Driver = TaskDriver & { stats?: InferenceDriver["stats"] };

/** Open a server with a health port and the API, both on free ports. It is closed when the test finishes. */
async function metricsServer(files: Record<string, string> = echo, driver: Driver = fakeInference().driver) {
  const workspace = await serverWorkspace(files);
  const server = await openServer({
    workspace,
    memory: true,
    ...(await settingsOption(workspace)),
    env: {},
    healthPort: 0,
    apiPort: 0,
    inference: () => Promise.resolve(driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  if (server.healthPort === undefined || server.apiPort === undefined) {
    throw new Error("No port");
  }
  return { server, health: server.healthPort, api: server.apiPort };
}

/** Start a run through the API and wait until history says it has finished. */
async function run(api: number, task: string, input = {}) {
  const started = await call(api, "POST", "/runs", JSON.stringify({ task, input }));
  const { runId } = started.json as { runId: string };
  await settledRun(api, runId);
  return runId;
}

const runs = (task: string, outcome: string) => ["quasit_runs_total", { task, outcome }] as const;

test("a scrape counts each finished run by task and outcome, with its duration", async () => {
  const { health, api } = await metricsServer({ ...echo, ...failing });
  await run(api, "echo");
  await run(api, "fail");
  const text = await scrapeUntil(health, got => sample(got, ...runs("fail", "failed")) !== undefined);
  expect(sample(text, ...runs("echo", "succeeded"))).toBe(1);
  expect(sample(text, ...runs("fail", "failed"))).toBe(1);
  expect(sample(text, ...runs("echo", "failed"))).toBeUndefined();
  expect(sample(text, "quasit_run_duration_seconds_count", { task: "echo" })).toBe(1);
  expect(sample(text, "quasit_run_duration_seconds_count", { task: "fail" })).toBe(1);
  expect(sample(text, "quasit_run_duration_seconds_bucket", { task: "echo", le: "+Inf" })).toBe(1);
  expect(text).not.toContain("planted-failure-message");
  // The fake driver has no stats, so the inference metrics are left out.
  expect(text).not.toContain("quasit_inference_");
});

test("a failed run and the notification it starts are each counted once", async () => {
  const { health, api } = await metricsServer(notifying({ ...echo, ...failing }));
  await run(api, "fail");
  const text = await scrapeUntil(health, got => sample(got, ...runs("ops/notify", "succeeded")) === 1);
  expect(sample(text, ...runs("fail", "failed"))).toBe(1);
  expect(sample(text, "quasit_run_duration_seconds_count", { task: "fail" })).toBe(1);
  expect(sample(text, "quasit_run_duration_seconds_count", { task: "ops/notify" })).toBe(1);
  expect(labelValues(text, "quasit_runs_total", "task")).toEqual(new Set(["fail", "ops/notify"]));
});

test("a run that times out is counted as failed at once, while its driver still runs", async () => {
  const stuck = Promise.withResolvers<undefined>();
  const driver: Driver = {
    versions: [1],
    close: () => Promise.resolve(),
    open: () =>
      Promise.resolve({
        // Ignores the abort, so the execution goes on after the timeout has settled the result.
        run: async () => {
          await stuck.promise;
          return {};
        },
        dispose: () => Promise.resolve(),
      }),
  };
  const files = { "tasks/stuck/task.yaml": inference("fake/stuck", "limits: { timeoutMs: 500 }\n") };
  const { health, api } = await metricsServer({ ...files, "tasks/stuck/task.md": "Wait.\n" }, driver);
  // Registered after the server's own cleanup, so it runs first and the server can close.
  onTestFinished(() => {
    stuck.resolve(undefined);
  });
  const started = await call(api, "POST", "/runs", JSON.stringify({ task: "stuck", input: {} }));
  expect(started.status).toBe(202);
  const text = await scrapeUntil(health, got => sample(got, ...runs("stuck", "failed")) === 1);
  expect(sample(text, ...runs("stuck", "cancelled"))).toBeUndefined();
  expect(sample(text, "quasit_run_duration_seconds_count", { task: "stuck" })).toBe(1);
});

test("a run's duration is observed in seconds from its start to its result", async () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const fake = fakeInference();
  const hold = { "tasks/hold/task.yaml": inference("fake/hold"), "tasks/hold/task.md": "Wait.\n" };
  const { health, api } = await metricsServer(hold, fake.driver);
  const started = await call(api, "POST", "/runs", JSON.stringify({ task: "hold", input: {} }));
  expect(started.status).toBe(202);
  await fake.holding(1);
  vi.advanceTimersByTime(300);
  fake.release();
  const text = await scrapeUntil(health, got => sample(got, ...runs("hold", "succeeded")) === 1);
  const bucket = (le: string) => sample(text, "quasit_run_duration_seconds_bucket", { task: "hold", le });
  expect([bucket("0.1"), bucket("0.5"), bucket("+Inf")]).toEqual([0, 1, 1]);
  expect(sample(text, "quasit_run_duration_seconds_sum", { task: "hold" })).toBeCloseTo(0.3, 9);
});

test("a refusal is counted by its code without a task label", async () => {
  const { health, api } = await metricsServer({ ...echo, ...small });
  const refused = await call(api, "POST", "/runs", JSON.stringify({ task: "small", input: { text: "x".repeat(64) } }));
  expect(refused.status).toBe(413);
  const text = (await scrape(health)).text;
  expect(sample(text, "quasit_run_refusals_total", { code: "limit" })).toBe(1);
  expect(labelValues(text, "quasit_", "task")).toEqual(new Set());
  expect(text).not.toContain("small");
});

test("a POST /runs naming an unknown task adds no label value", async () => {
  const { health, api } = await metricsServer();
  const unknown = await call(api, "POST", "/runs", JSON.stringify({ task: "nonesuch-7f3a", input: {} }));
  const text = (await scrape(health)).text;
  expect(labelValues(text, "quasit_", "task")).toEqual(new Set());
  expect(text).not.toContain("nonesuch-7f3a");
  expect(unknown.status).toBe(404);
});

test("/metrics answers GET and HEAD with the exposition, 405 for other methods and 404 for other paths", async () => {
  const { health } = await metricsServer();
  const got = await scrape(health);
  expect(got.status).toBe(200);
  expect(got.headers["content-type"]).toBe("text/plain; version=0.0.4; charset=utf-8");
  expect(got.headers["cache-control"]).toBe("no-store");
  expect(got.text).toContain("# TYPE quasit_runs_total counter");
  const head = await scrape(health, "HEAD");
  expect([head.status, head.text, head.headers["content-type"]]).toEqual([200, "", got.headers["content-type"]]);
  for (const method of ["POST", "PUT", "DELETE"]) {
    const refused = await scrape(health, method);
    expect([refused.status, refused.headers.allow, refused.headers["cache-control"]]).toEqual([
      405,
      "GET, HEAD",
      "no-store",
    ]);
  }
  for (const path of ["/metrics/", "/metrics?name=quasit_runs_total", "/Metrics"]) {
    expect((await scrape(health, "GET", path)).status).toBe(404);
  }
});

/** An inference driver whose stats are set by the test, which counts every session it opens and every read. */
function countingDriver() {
  const counts = { opened: 0, read: 0 };
  const stats = { active: 2, opened: 7, completed: 4, failed: 3, cancelled: 1, waiting: 5, elapsedMs: 1500 };
  const driver: Driver = {
    versions: [1],
    close: () => Promise.resolve(),
    open(): Promise<Execution> {
      counts.opened++;
      return Promise.reject(new Error("A scrape opened a session"));
    },
    stats() {
      counts.read++;
      return { ...stats } as unknown as ReturnType<InferenceDriver["stats"]>;
    },
  };
  return { driver, counts, stats };
}

test("a scrape reads the inference driver's stats and starts no session", async () => {
  const fake = countingDriver();
  const { health } = await metricsServer(echo, fake.driver);
  const text = (await scrape(health)).text;
  expect(fake.counts).toMatchObject({ opened: 0 });
  expect(fake.counts.read).toBeGreaterThan(0);
  expect(sample(text, "quasit_inference_sessions_active")).toBe(2);
  expect(sample(text, "quasit_inference_sessions_opened_total")).toBe(7);
  expect(sample(text, "quasit_inference_prompts_completed_total")).toBe(4);
  expect(sample(text, "quasit_inference_prompts_failed_total")).toBe(3);
  expect(sample(text, "quasit_inference_prompts_cancelled_total")).toBe(1);
  expect(sample(text, "quasit_inference_sessions_waiting")).toBe(5);
  expect(text).not.toContain("quasit_inference_capacity_rejections_total");
  expect(sample(text, "quasit_inference_prompt_seconds_total")).toBe(1.5);
  expect(text).toContain("# TYPE quasit_inference_sessions_opened_total counter");
  expect(text).toContain("# TYPE quasit_inference_sessions_active gauge");
  expect(text).toContain("# TYPE quasit_inference_sessions_waiting gauge");
  // Values are read at each scrape, not copied once.
  Object.assign(fake.stats, { active: 0, opened: 9 });
  const later = (await scrape(health)).text;
  expect([
    sample(later, "quasit_inference_sessions_active"),
    sample(later, "quasit_inference_sessions_opened_total"),
  ]).toEqual([0, 9]);
  expect(fake.counts.opened).toBe(0);
});

test("stats that throw are answered 500 with no body to GET and HEAD, and the next scrape recovers", async () => {
  const fake = countingDriver();
  let throwing = true;
  const driver: Driver = {
    ...fake.driver,
    stats() {
      if (throwing) {
        throw new Error("planted-stats-failure");
      }
      return { ...fake.stats } as unknown as ReturnType<InferenceDriver["stats"]>;
    },
  };
  const { health } = await metricsServer(echo, driver);
  for (const method of ["GET", "HEAD"]) {
    const failed = await scrape(health, method);
    expect([failed.status, failed.text, failed.headers["cache-control"]]).toEqual([500, "", "no-store"]);
  }
  throwing = false;
  const recovered = await scrape(health);
  expect(recovered.status).toBe(200);
  expect(sample(recovered.text, "quasit_inference_sessions_opened_total")).toBe(7);
});

test("two servers in one process keep their own metrics", async () => {
  const first = await metricsServer();
  const second = await metricsServer();
  await run(first.api, "echo");
  await scrapeUntil(first.health, got => sample(got, ...runs("echo", "succeeded")) === 1);
  const other = (await scrape(second.health)).text;
  expect(sample(other, ...runs("echo", "succeeded"))).toBeUndefined();
  expect(other).toContain("# TYPE quasit_runs_total counter");
});
