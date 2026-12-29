import type { TestAnswer } from "@quasit/api";
import type { Case } from "@quasit/catalog/case";

import type { CallPath } from "./call-paths.js";
import type { Modes } from "./modes.js";
import type { RecordedAnswers, Source } from "./recorded.js";

/**
 * The entries a pin sends of a saved case, by target, as those of a run: a target's only answer answers any input, so
 * that the pin holds while the test's input changes, and several are sent as the case has them.
 */
export const caseAnswers = ({ answers }: Case): RecordedAnswers =>
  new Map(
    Object.entries(answers)
      .filter(([, entries]) => entries.length > 0)
      .map(([target, entries]): [string, TestAnswer[]] => [
        target,
        entries.length === 1 ? entries.map(({ output }) => ({ output })) : [...entries],
      ]),
  );

/** Whether a case's `live` names a target, as it stands or by `<prefix>/*`. */
const names = (live: readonly string[], target: string) =>
  live.some(each => each === target || (each.endsWith("/*") && target.startsWith(each.slice(0, -1))));

/**
 * A saved case as a test's source: its input, its answers pinned, and each tool of the panel's `rows` it makes live and
 * does not answer live, since the server answers a call before it asks whether its target is live.
 */
export function caseSource(saved: Case, rows: readonly CallPath[]): Source & { readonly modes: Modes } {
  const recorded = caseAnswers(saved);
  const live = rows.filter(({ node }) => node.task === undefined && names(saved.live, node.target));
  const modes: Modes = new Map([
    ...live.map(({ node }) => [node.target, "live"] as const),
    ...[...recorded.keys()].map(target => [target, "pinned"] as const),
  ]);
  return { input: saved.input, recorded, modes };
}
