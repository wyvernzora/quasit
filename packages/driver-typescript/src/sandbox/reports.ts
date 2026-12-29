import type { Worker } from "node:worker_threads";

import type { Json } from "@quasit/core";

import type { executionBudget } from "./budget.js";
import { dispatch } from "./dispatch.js";
import { SandboxError } from "./error.js";
import type { Reply, Report, Request } from "./messages.js";
import type { SandboxOptions, SandboxTool } from "./options.js";
import type { SandboxOutcome } from "./outcome.js";

export interface SandboxHost {
  readonly worker: Worker;
  readonly outcome: SandboxOutcome;
  readonly budget: ReturnType<typeof executionBudget>;
  readonly tools: SandboxTool[];
  readonly drained: SandboxOptions["drained"];
  /** Whether the run goes on, after stopping it when a limit has passed. */
  readonly running: () => boolean;
  readonly failures: Map<number, unknown>;
  replyBytesLeft: number;
}

export function listen(host: SandboxHost) {
  const { worker, outcome } = host;
  worker.once("error", () => {
    outcome.fail("execution");
  });
  worker.once("exit", () => {
    if (!outcome.stopped.aborted) {
      outcome.fail("execution");
    }
  });
  worker.on("message", (report: Report) => {
    receive(host, report);
  });
}

function receive(host: SandboxHost, report: Report) {
  if (!host.running()) {
    return;
  }
  if (report === "ready") {
    host.budget.startGuest();
    host.worker.postMessage("start");
    return;
  }
  if (report === "drained") {
    host.drained?.();
    return;
  }
  if ("failed" in report) {
    // A call failure the task let escape fails it with that call's own error. The first settlement wins.
    if (host.failures.has(report.failed)) {
      host.outcome.rejectWith(host.failures.get(report.failed));
    }
    host.outcome.fail("bridge");
    return;
  }
  if ("failure" in report) {
    host.outcome.fail(report.failure);
    return;
  }
  if ("result" in report) {
    settleResult(host, report.result);
    return;
  }
  forward(host, report);
}

function settleResult({ outcome }: SandboxHost, result: string) {
  try {
    outcome.succeed(JSON.parse(result) as Json);
  } catch {
    outcome.fail("bridge");
  }
}

function forward(host: SandboxHost, request: Request) {
  void dispatch(request, host.tools, host.outcome.stopped, host.failures).then(
    reply => {
      deliver(host, reply);
    },
    (error: unknown) => {
      host.outcome.fail(error instanceof SandboxError && error.code === "limit" ? "limit" : "bridge");
    },
  );
}

function deliver(host: SandboxHost, reply: Reply) {
  if (!host.running()) {
    return;
  }
  host.replyBytesLeft -= Buffer.byteLength(reply.output ?? "");
  if (host.replyBytesLeft < 0) {
    host.outcome.fail("limit");
    return;
  }
  host.worker.postMessage(reply);
}
