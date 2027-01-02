import type { PendingNoticePage, SavedWorkflowState } from "@quasit/api/internal";

import type { LiveConnection } from "../connections/entries.js";
import { connectionState } from "../connections/state.js";
import { brokenLines } from "../connections/words.js";
import { connectionHash, taskHash, workflowHash } from "../routes/hashes.js";
import { dayStart, startedText } from "../runs/words.js";
import type { LiveSettings } from "../saved/settings.js";
import { sentence } from "../workflows/change/faults.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";

import { type AttentionRow, type Open, openAt } from "./rows.js";
import { counted } from "./words.js";

/** What the server told last, as far as it could be read. */
interface Told {
  readonly settings?: LiveSettings | undefined;
  readonly states?: readonly SavedWorkflowState[] | undefined;
  readonly notices?: PendingNoticePage | undefined;
}

/** What a live task, a workflow or a connection is called, by its ID. */
type NameOf = (id: string) => string | undefined;

type Blocker = SavedWorkflowState["blockers"][number];

/** One thing that is wrong, where it is repaired if that is not with what has the row, and when it was if it is over. */
interface Trouble {
  readonly text: string;
  readonly when?: string;
  readonly open?: Open | undefined;
}

const passing: readonly string[] = ["closed", "changed"];

/** Whether somebody has to do something about it. The rest passes by itself. */
const isLasting = (code: string) => !passing.includes(code);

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

/** Whether it is wrong in the workflow: what it gives its task, or that it names something that is gone. */
const isOfWorkflow = (code: string) =>
  code.startsWith("input_") || ["unrecordable", "unknown_task", "unknown_connection"].includes(code);

/** The page of the connection or the task at fault, unless the fault is in the workflow. */
function pageOf({ kind, id, code }: Pick<Blocker, "kind" | "id" | "code">, nameOf: NameOf): Open | undefined {
  const text = nameOf(id) ?? kind;
  const pages = { connection: openAt(text, connectionHash(id)), task: openAt(text, taskHash(id)) };
  return isOfWorkflow(code) ? undefined : pages[kind as keyof typeof pages];
}

/** A reason about something of this kind that has no name here. */
const unnamedText = (code: string, kind: string, tool?: string) =>
  sentence(code, "a " + kind, tool).replace(/^a /, "A ");

const blockerText = ({ code, kind, tool }: Blocker, name: string | undefined) =>
  name === undefined ? unnamedText(code, kind, tool) : sentence(code, name, tool);

const misfitText = "What the run would be given does not fit the task, or is too large to be kept.";

/** Why the source of a workflow starts nothing. */
function ofSource({ source, isReady }: SavedWorkflowState, taskId: string, nameOf: NameOf): Trouble[] {
  const { disposition, reason = "" } = source?.last ?? {};
  if (source?.cursor.state === "changed") {
    return [{ text: "Its source was changed, and is not asked until somebody chooses where it goes on." }];
  }
  if (disposition === "failed") {
    const open = pageOf({ kind: "task", id: taskId, code: "" }, nameOf);
    return [{ text: "Its source failed the last time it was asked: " + reason + ".", open }];
  }
  // While something blocks the workflow, that is why. Refused for what was not there, its items are offered again.
  return disposition === "refused" && reason === "invalid" && isReady
    ? [{ text: "No run could be started for what its source found. " + misfitText }]
    : [];
}

/** The last time of its schedule, if that was decided today and no run was started, for what does not block it now. */
function ofSchedule({ schedule, isReady }: SavedWorkflowState, now: number): Trouble[] {
  const last = schedule?.last;
  if (last?.disposition !== "refused" || last.decidedAt < dayStart(now) || !isReady) {
    return [];
  }
  const why = last.reason === "invalid" ? misfitText : "Something that it needs was not there.";
  return [{ text: "The run of this time was not started. " + why, when: startedText(last.slot, now) }];
}

function ofWorkflow(workflow: LiveWorkflow, state: SavedWorkflowState, nameOf: NameOf, now: number) {
  const { workflowId, name, producer } = workflow;
  const troubles: Trouble[] = state.blockers
    .filter(({ code }) => isLasting(code))
    .map(one => ({
      text: blockerText(one, one.id === workflowId ? "It" : nameOf(one.id)),
      open: pageOf(one, nameOf),
    }));
  if (troubles.length > 0 && state.omitted > 0) {
    troubles.push({ text: counted(state.omitted, "more thing blocks it.", "more things block it.") });
  }
  troubles.push(...(producer.kind === "poll" ? ofSource(state, producer.taskId, nameOf) : ofSchedule(state, now)));
  const open = openAt(name, workflowHash(workflowId, "config"));
  return problemRows({ kind: "workflow", id: workflowId, subject: name, open }, troubles);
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

/** What keeps connections, workflows and the failure task from working, by what the server told. */
export function problemsOf({ settings, states = [], notices }: Told, nameOf: NameOf, now = Date.now()): AttentionRow[] {
  const stateOf = new Map(states.map(state => [state.workflowId, state]));
  const { connections = [], workflows = [], server } = settings ?? {};
  return [
    ...(settings ? connections.flatMap(connection => ofConnection(connection, settings)) : []),
    ...workflows.flatMap(workflow => {
      const state = stateOf.get(workflow.workflowId);
      return workflow.enabled && state ? ofWorkflow(workflow, state, nameOf, now) : [];
    }),
    ...(notices ? ofNotices(notices, server?.failureTaskId ?? null, nameOf) : []),
  ];
}
