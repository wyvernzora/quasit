// What no server answers any more and code of the console that no page reaches still names. It goes with that code.
import type { ConversationMessage } from "./generated/types/conversationMessage.js";
import type { RunOrigin } from "./generated/types/runOrigin.js";
import type { TokenUsage } from "./generated/types/tokenUsage.js";
import { send, type SendOptions } from "./send.js";

type Free = Record<string, unknown>;
type Texts = Record<string, string>;
type Overlay = Record<string, string | null>;

export interface OverlayBody {
  overlay?: Overlay;
}

export interface Diagnostic {
  file: string;
  line?: number;
  column?: number;
  code: string;
  message: string;
}

interface Binding {
  file: string;
  alias: string;
}

export interface CheckAnswer {
  ok: boolean;
  diagnostics: Diagnostic[];
  unreachable: string[];
  unusable: string[];
  unverified: (Binding & { target: string })[];
  references: (Binding & { line: number; column: number })[];
  unreferenced: Binding[];
  types: Texts;
  commit?: string;
}

export interface ListedTask {
  name: string;
  driver: string;
  description: string;
  path?: string;
  unlisted?: "mounted" | "cases" | "long";
  tools: { alias: string; target: string; pinned?: string[] }[];
}

export interface WorkspaceTasks {
  tasks: ListedTask[];
  unloaded: { path: string; message: string }[];
  commit?: string;
}

export interface ReadCommit200 {
  commit?: string;
  message?: string;
  committedAt?: number;
}

export type ReadWorkspaceFiles200Files = Texts;

interface DraftStamp {
  version: number;
  base: string;
}

export interface Draft extends DraftStamp {
  overlay: Overlay;
  published?: { commit: string; version: number };
}

export interface StartRunBody {
  task: string;
  input?: Free;
  test?: { live?: string[]; answers?: Record<string, { input?: Free; output: Free }[]> };
  overlay?: Overlay;
}

interface Payload {
  value?: Free;
  redacted?: true;
  redactedPaths?: string[][];
}

export type CallStartedMode = "pinned" | "mocked" | "live" | "refused";
export type RunOutcome = "succeeded" | "failed" | "cancelled";
export type RunStatus = RunOutcome | "running" | "interrupted";

interface CallEvent {
  at: number;
  invocationId: string;
}

export interface CallStarted extends CallEvent {
  type: "started";
  queuedAt?: number;
  parentId?: string;
  position: number;
  name: string;
  revision?: string;
  driver: string;
  readOnly?: true;
  mode?: CallStartedMode;
  unlisted?: true;
  input?: Payload;
}

export interface CallFinished extends CallEvent {
  type: "finished";
  status: RunOutcome;
  output?: Payload;
  error?: string;
  errorText?: string;
  usage?: TokenUsage;
}

export type RunEvent =
  | CallStarted
  | CallFinished
  | (CallEvent & { type: "message"; message: ConversationMessage })
  | (CallEvent & { type: "retry"; reason: string })
  | { type: "ended"; at: number; status: RunOutcome; error?: string };

export interface ReadRun200 {
  run: {
    runId: string;
    task: string;
    startedAt: number;
    status: RunStatus;
    endedAt?: number;
    commit?: string;
    test?: true;
    overlayDigest?: string;
    workflow?: { id: string; name: string };
    origin?: RunOrigin;
    failedRun?: string;
  };
  events: RunEvent[];
  incompleteTail?: true;
}

export type ReadRunStatsWindow = "1h" | "24h" | "7d" | "30d";

export interface ReadRunStatsParams {
  window?: ReadRunStatsWindow;
  task?: string;
  workflow?: string;
  test?: "true" | "false";
  origin?: RunOrigin;
}

export interface RunStatsSlicesItem {
  from: string;
  runs: number;
  failed: number;
}

export interface RunStats {
  from: string;
  to: string;
  runs: number;
  previousRuns: number;
  byStatus: Record<RunStatus, number>;
  durationMs?: { median: number; p95: number };
  slices: RunStatsSlicesItem[];
  running: { count: number; oldestStartedAt?: string };
}

const read = <Answer>(path: string, options: SendOptions = {}) => send<Answer>(path, { ...options, method: "GET" });

const write = <Answer>(path: string, method: "POST" | "PUT", body: object, options: SendOptions = {}) =>
  send<Answer>(path, {
    ...options,
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const withQuery = (path: string, query: Readonly<Record<string, string>>) =>
  Object.keys(query).length > 0 ? path + "?" + new URLSearchParams(query).toString() : path;

export const readCommit = (options?: SendOptions) => read<ReadCommit200>("/commit", options);

export const listTasks = (options?: SendOptions) => read<WorkspaceTasks>("/tasks", options);

export const listOverlaidTasks = (body: OverlayBody, options?: SendOptions) =>
  write<WorkspaceTasks>("/tasks", "POST", body, options);

export const readWorkspaceFiles = (query: { commit?: string } = {}, options?: SendOptions) =>
  read<{ files: ReadWorkspaceFiles200Files; commit?: string; overlays?: boolean }>(withQuery("/files", query), options);

export const checkWorkspace = (body: OverlayBody, options?: SendOptions) =>
  write<CheckAnswer>("/check", "POST", body, options);

export const startRun = (body: StartRunBody, options?: SendOptions) =>
  write<{ runId: string }>("/runs", "POST", body, options);

export const readRun = (runId: string, options?: SendOptions) => read<ReadRun200>("/runs/" + runId, options);

export const readTaskSource = (runId: string, task: string, options?: SendOptions) =>
  read<{ task: string; commit: string; files: { name: string; text: string }[] }>(
    "/runs/" + runId + "/source/" + task,
    options,
  );

export const readRunStats = (query: ReadRunStatsParams = {}, options?: SendOptions) =>
  read<RunStats>(withQuery("/runs/stats", { ...query }), options);

export const readDraft = (options?: SendOptions) => read<Draft>("/draft", options);

export const writeDraft = (body: { version: number; overlay: Overlay; base?: string }, options?: SendOptions) =>
  write<DraftStamp>("/draft", "PUT", body, options);
