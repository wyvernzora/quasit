import { formatDuration } from "../format/durations.js";

import type { Call } from "./call-tree.js";

/** How long a call took, or has taken so far while it runs; undefined where that is not recorded. */
export function callMs(call: Call, now: number) {
  if (call.durationMs !== undefined) {
    return call.durationMs;
  }
  return call.status === "running" ? Math.max(0, now - call.startedAt) : undefined;
}

/** A call's duration as the tree shows it, or nothing for one of which it is not recorded. */
export function callTime(call: Call, now: number) {
  const ms = callMs(call, now);
  return ms === undefined ? "" : formatDuration(ms);
}

/**
 * How long the run spans in the track: from its root's start to the latest end known among its calls, a call still
 * running ending now. An interrupted run's root never finished, so its last known time is a call's end. At least 1 ms.
 */
export function runSpan(calls: readonly Call[], root: Call, now: number) {
  return calls.reduce((most, call) => Math.max(most, call.startedAt - root.startedAt + (callMs(call, now) ?? 0)), 1);
}

const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

/**
 * Where a call's timing bar sits in the track of a run that spans `span` ms, in whole percent: its start from the
 * root's, and its width, at least 1%, both kept inside the track.
 */
export function timingBar(call: Call, root: Call, now: number, span: number) {
  const left = clamp(Math.round(((call.startedAt - root.startedAt) / span) * 100), 0, 99);
  return { left, width: clamp(Math.round(((callMs(call, now) ?? 0) / span) * 100), 1, 100 - left) };
}

/** When a call started into the run and how long it took, as a sentence. */
export function timingText(call: Call, root: Call, now: number) {
  const start = "Started " + formatDuration(Math.max(0, call.startedAt - root.startedAt)) + " into the run";
  const ms = callMs(call, now);
  if (ms !== undefined) {
    return start + ", took " + formatDuration(ms) + (call.status === "running" ? " so far." : ".");
  }
  return start + (call.status === "unfinished" ? ", with no known end." : ". How long it took is not recorded.");
}
