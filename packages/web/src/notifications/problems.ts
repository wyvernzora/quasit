import type { PendingNoticePage, SavedAutomationState } from "@quasit/api/internal";

import type { LiveConnection } from "../connections/entries.js";
import { connectionState } from "../connections/state.js";
import { brokenLines } from "../connections/words.js";
import { connectionHash, taskHash, automationHash } from "../routes/hashes.js";
import { dayStart, startedText } from "../runs/words.js";
import { heldText, type RunsState } from "../saved/held.js";
import type { LiveSettings } from "../saved/settings.js";
import { sentence } from "../automations/change/faults.js";
import { isLasting, type NameOf, pageOf, type Reason, reasonsFor, unnamedText } from "../automations/live/blockers.js";
import type { LiveAutomation } from "../automations/live/entries.js";

import { type AttentionRow, type Open, openAt } from "./rows.js";
import { counted } from "./words.js";

/** What the server told last, as far as it could be read. */
interface Told {
  readonly settings?: LiveSettings | undefined;
  readonly states?: readonly SavedAutomationState[] | undefined;
  readonly notices?: PendingNoticePage | undefined;
  readonly runs?: RunsState | undefined;
}

/** One thing that is wrong, where it is repaired if that is not with what has the row, and when it was if it is over. */
interface Trouble extends Reason {
  readonly when?: string;
}

/** What has a row: its name or what stands for it, and its page. */
interface Subject {
  readonly kind: string;
  /** What tells it from the others of its kind. */
  readonly id: string;
  readonly subject: string;
  readonly open: Open | undefined;
}

/** The row of what is wrong with one thing, which opens where the first of it is repaired. None if nothing is. */
function problemRows({ kind, id, subject, open }: Subject, troubles: readonly Trouble[]): AttentionRow[] {
  const detail = [...new Set(troubles.map(({ text }) => text))].join(" ");
  const row = { key: kind + " " + id, problem: true, kind: "Problem: " + kind, subject, detail };
  const [first] = troubles;
  return first ? [{ ...row, when: first.when ?? "Now", open: first.open ?? open }] : [];
}

/** What the live settings tell of it. Whether its service answers is asked on the page of the connection alone. */
function ofConnection(connection: LiveConnection, settings: LiveSettings) {
  const { connectionId, name, auth } = connection;
  const state = connectionState(connection, settings, { isAsking: true });
  const [title, line] = brokenLines(name, state, auth?.secret);
  const troubles = state.state === "broken" ? [{ text: line === "" ? title + "." : line }] : [];
  const open = openAt(name, connectionHash(connectionId));
  return problemRows({ kind: "connection", id: connectionId, subject: name, open }, troubles);
}

const misfitText = "What the run would be given does not fit the task, or is too large to be kept.";

/** Why the source of an automation starts nothing. */
function ofSource({ source, isReady }: SavedAutomationState, taskId: string, nameOf: NameOf): Trouble[] {
  const { disposition, reason = "" } = source?.last ?? {};
  if (source?.cursor.state === "changed") {
    return [{ text: "Its source was changed, and is not asked until somebody chooses where it goes on." }];
  }
  if (disposition === "failed") {
    const open = pageOf({ kind: "task", id: taskId, code: "" }, nameOf);
    return [{ text: "Its source failed the last time it was asked: " + reason + ".", open }];
  }
  // While something blocks the automation, that is why. Refused for what was not there, its items are offered again.
  return disposition === "refused" && reason === "invalid" && isReady
    ? [{ text: "No run could be started for what its source found. " + misfitText }]
    : [];
}

/** The last time of its schedule, if that was decided today and no run was started, for what does not block it now. */
function ofSchedule({ schedule, isReady }: SavedAutomationState, now: number): Trouble[] {
  const last = schedule?.last;
  if (last?.disposition !== "refused" || last.decidedAt < dayStart(now) || !isReady) {
    return [];
  }
  const why = last.reason === "invalid" ? misfitText : "Something that it needs was not there.";
  return [{ text: "The run of this time was not started. " + why, when: startedText(last.slot, now) }];
}

function ofAutomation(automation: LiveAutomation, state: SavedAutomationState, nameOf: NameOf, now: number) {
  const { automationId, name, producer } = automation;
  const troubles: Trouble[] = [
    ...reasonsFor(state, nameOf),
    ...(producer.kind === "poll" ? ofSource(state, producer.taskId, nameOf) : ofSchedule(state, now)),
  ];
  const open = openAt(name, automationHash(automationId, "config"));
  return problemRows({ kind: "automation", id: automationId, subject: name, open }, troubles);
}

const connectionCodes: readonly string[] = [
  ...["unknown_connection", "unknown_account", "missing_secret", "secret_missing", "secret_unreadable"],
  ...["secrets_off", "connection_refused", "no_grant", "no_authority"],
];

/** The failures of which the failure task cannot be told. They tell only what is wrong, and not with which thing. */
function ofNotices({ notices, next }: PendingNoticePage, taskId: string | null, nameOf: NameOf) {
  const waiting = notices.filter(({ blockers = [] }) => blockers.some(isLasting));
  const count = (next === undefined ? "" : "At least ") + counted(waiting.length, "failure waits", "failures wait");
  const troubles = waiting.flatMap(({ blockers = [] }) =>
    blockers.filter(isLasting).map(code => {
      const isOfConnection = connectionCodes.includes(code);
      return {
        text: isOfConnection ? unnamedText(code, "connection") : sentence(code),
        open: isOfConnection ? openAt("Connections", connectionHash()) : undefined,
      };
    }),
  );
  const open = taskId === null ? undefined : openAt(nameOf(taskId) ?? "task", taskHash(taskId));
  const rows = problemRows({ kind: "failure task", id: "", subject: "Task told about failures", open }, troubles);
  return rows.map(row => ({ ...row, detail: count + " to be told. " + row.detail }));
}

/** That the server holds all runs, which stays until it is started again. */
function ofServer(runs: RunsState | undefined) {
  const text = heldText(runs);
  const subject = { kind: "server", id: "", subject: "Runs are held", open: undefined };
  return problemRows(subject, text === undefined ? [] : [{ text }]);
}

/** What keeps the server, connections, automations and the failure task from working, by what the server told. */
export function problemsOf(
  { settings, states = [], notices, runs }: Told,
  nameOf: NameOf,
  now = Date.now(),
): AttentionRow[] {
  const stateOf = new Map(states.map(state => [state.automationId, state]));
  const { connections = [], automations = [], server } = settings ?? {};
  return [
    ...ofServer(runs),
    ...(settings ? connections.flatMap(connection => ofConnection(connection, settings)) : []),
    ...automations.flatMap(automation => {
      const state = stateOf.get(automation.automationId);
      return automation.enabled && state ? ofAutomation(automation, state, nameOf, now) : [];
    }),
    ...(notices ? ofNotices(notices, server?.failureTaskId ?? null, nameOf) : []),
  ];
}
