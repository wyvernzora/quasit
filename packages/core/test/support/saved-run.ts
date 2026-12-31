import type { EvaluatedRun, QuasitError, TaskLimits } from "@quasit/core";

import { attemptOn, hostTool, type JournalRecord, type World } from "./journal.js";
import { limited } from "./journal-world.js";
import { type RunTime, slowJournal } from "./run-time.js";
import { type Handler, task } from "./test-run.js";

const send = { alias: "send", target: "t/send" };
const to = (name: string) => ({ alias: name, target: name });

/** Calls each in turn, and answers how each ended. */
export const telling =
  (...aliases: string[]): Handler =>
  async ({ call }) => {
    const ends: string[] = [];
    for (const alias of aliases) {
      const end = call(alias, {}).then(
        () => alias,
        (error: unknown) => (error as QuasitError).code,
      );
      ends.push(await end);
    }
    return { ends };
  };

export interface Family {
  readonly limits?: Readonly<Record<string, Partial<TaskLimits>>>;
  readonly handlers?: Readonly<Record<string, Handler>>;
}

/** `root` may call `child` and `other`, and `child` may call `leaf`. Each may send something, which `sent` has. */
export function sendingFamily({ limits = {}, handlers = {} }: Family = {}) {
  const sent: string[] = [];
  const revisions = [
    task("root", [send, to("child"), to("other")]),
    task("child", [send, to("leaf")]),
    task("other", [send]),
    task("leaf", [send]),
  ].map(one => limited(one, limits[one.manifest.name] ?? {}));
  const world: World = {
    revisions,
    handlers: { other: telling("send"), leaf: telling("send"), ...handlers },
    tools: [hostTool("t/send", () => Promise.resolve({}))],
    decorateEdge: ({ manifest }, _binding, tool) => ({
      ...tool,
      execute: (input, signal) => {
        sent.push(manifest.name);
        return tool.execute(input, signal);
      },
    }),
  };
  return { ...world, sent };
}

/** Evaluate the family by the run's clock, over what earlier attempts saved. */
export function goOn(
  time: RunTime,
  family: Family,
  saved: readonly JournalRecord[] = [],
  { waits = {}, ...run }: Partial<EvaluatedRun> & { readonly waits?: Record<string, number> } = {},
) {
  const world = sendingFamily(family);
  const made = attemptOn(world, slowJournal(time, waits, saved), { clock: time.clock, ...run });
  return { ...made, sent: world.sent };
}
