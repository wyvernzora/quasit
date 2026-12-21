import { onTestFinished, vi } from "vitest";

import { triggerFiles, triggerServer } from "./trigger-workspace.js";

/** Fake every clock the scheduler and the run deadlines read, starting at the given instant. */
export function clocks(start: string) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  vi.setSystemTime(new Date(start));
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

/** The workspace files for a workflow `flow` with one schedule trigger, given its `with` and further keys as YAML. */
export function scheduled(settings: string, extra = "") {
  return triggerFiles({ flow: `[{ source: schedule, with: ${settings}${extra} }]` });
}

interface Fired {
  readonly workflow: string;
  /** The fake clock when the scheduler asked for the run. */
  readonly at: string;
  readonly scheduledAt: string | undefined;
}

/**
 * Open a trigger server and record each run the scheduler asks the engine for, at the moment it asks, which is before
 * any log line. `settle` waits until every run asked for has finished or been refused.
 */
export async function scheduleServer(...args: Parameters<typeof triggerServer>) {
  const t = await triggerServer(...args);
  const { engine } = t.server;
  const start = engine.start.bind(engine);
  const fired: Fired[] = [];
  vi.spyOn(engine, "start").mockImplementation((workflow, input, options) => {
    if (options?.record !== false) {
      const items = input.items as { scheduledAt?: string }[] | undefined;
      fired.push({ workflow, at: new Date().toISOString(), scheduledAt: items?.[0]?.scheduledAt });
    }
    return start(workflow, input, options);
  });
  const settle = () => t.until(() => t.count("run finished") + t.count("run refused") === fired.length);
  /** The `scheduledAt` of each run asked for, in order, for one workflow. */
  const times = (workflow = "flow") => fired.filter(run => run.workflow === workflow).map(run => run.scheduledAt);
  return { ...t, fired, settle, times };
}
