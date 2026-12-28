import { Counter, Histogram, type Registry } from "@prometheus-io/client";

/** Upper bounds in seconds, for runs that take from under a second to tens of minutes. */
const runBuckets = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600];

export type ServerInstruments = ReturnType<typeof serverInstruments>;

/** The server's counters and histogram, registered on `registers` in this order. */
export function serverInstruments(registers: Registry[]) {
  const runs = new Counter({
    name: "quasit_runs_total",
    help: "Runs that the server started and that have finished, by task and outcome.",
    labelNames: ["task", "outcome"] as const,
    registers,
  });
  const durations = new Histogram({
    name: "quasit_run_duration_seconds",
    help: "Time from asking for a run to its result, for the runs in quasit_runs_total.",
    labelNames: ["task"] as const,
    buckets: runBuckets,
    registers,
  });
  const refusals = new Counter({
    name: "quasit_run_refusals_total",
    help: "Runs that the engine refused to start, by error code.",
    labelNames: ["code"] as const,
    registers,
  });
  const polls = new Counter({
    name: "quasit_trigger_polls_total",
    help: "Ticks of polled triggers, by workflow ID and outcome.",
    labelNames: ["workflow", "outcome"] as const,
    registers,
  });
  return { runs, durations, refusals, polls };
}
