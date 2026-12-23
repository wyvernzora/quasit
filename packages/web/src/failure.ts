import type { Call } from "./trace.js";

/** A call that ended without its output: it failed, was cancelled, or never finished in a run that is over. */
export const broken = (call: Call) =>
  call.status === "failed" || call.status === "cancelled" || call.status === "unfinished";

const ended = (call: Call) => (call.durationMs === undefined ? Infinity : call.startedAt + call.durationMs);

/** Whether `a` ended before `b`: by time, and in the same millisecond by the order the trace records the finishes. */
const before = (a: Call, b: Call) =>
  ended(a) < ended(b) || (ended(a) === ended(b) && (a.finishOrder ?? Infinity) <= (b.finishOrder ?? Infinity));

/** The call a failure most likely came from among broken siblings: one that failed before one stopped for it. */
function cause(calls: readonly Call[]) {
  const candidates = calls.filter(broken);
  const failed = candidates.filter(call => call.status === "failed");
  const pool = failed.length ? failed : candidates;
  return pool.reduce<Call | undefined>((first, call) => (first && before(first, call) ? first : call), undefined);
}

/**
 * The calls from a broken root down to where its failure began, each a broken call made by the one before it: at
 * each step the call that failed, else one that stopped, and of several the one that ended first. Empty when no root
 * is broken. A broken call below a call that succeeded was caught there, so it is not on the path.
 */
export function failurePath(roots: readonly Call[]): Call[] {
  const path: Call[] = [];
  for (let call = cause(roots); call; call = cause(call.children)) path.push(call);
  return path;
}

/** Every call below `call`, in dispatch order. */
const below = (call: Call): Call[] => call.children.flatMap(child => [child, ...below(child)]);

/**
 * The host and connection calls that succeeded for real below a broken call: made, not pinned or mocked by a test
 * plan. Their effect may have happened although the run failed, so they are listed in dispatch order, each once.
 */
export function completedBeforeFailure(roots: readonly Call[]): Call[] {
  const found = new Set<Call>();
  const real = (call: Call) =>
    !call.task && call.status === "succeeded" && call.mode !== "pinned" && call.mode !== "mocked";
  for (const call of roots.flatMap(root => [root, ...below(root)]))
    if (broken(call)) for (const inner of below(call)) if (real(inner)) found.add(inner);
  return roots.flatMap(root => [root, ...below(root)]).filter(call => found.has(call));
}

/** The IDs of the calls above the call `id`, from its root down, or undefined when no call has that ID. */
export function ancestors(roots: readonly Call[], id: string): string[] | undefined {
  for (const call of roots) {
    if (call.id === id) return [];
    const inner = ancestors(call.children, id);
    if (inner) return [call.id, ...inner];
  }
  return undefined;
}

/** The call with the ID `id`, if the tree has one. */
export function findCall(roots: readonly Call[], id: string): Call | undefined {
  return roots.flatMap(root => [root, ...below(root)]).find(call => call.id === id);
}

/**
 * What the run screen says about how a run went wrong: the failure path of a run that failed or was cancelled, or for
 * an interrupted run, which a crash cut off whatever its calls were doing, no origin but the calls still open then.
 */
export function runFailure(roots: readonly Call[], status: string): { path: Call[]; open: Call[] } {
  if (status !== "interrupted") return { path: failurePath(roots), open: [] };
  const open = roots.flatMap(root => [root, ...below(root)]).filter(call => call.status === "unfinished");
  return { path: [], open };
}
