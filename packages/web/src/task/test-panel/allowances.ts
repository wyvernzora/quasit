import type { SavedTask } from "@quasit/api/internal";

import type { NamedTask } from "../../saved/members.js";

import type { Asked } from "./call-paths.js";
import { jsonObject } from "./json-object.js";

type Grant = Asked["may"]["modelGrants"][number];

/** What is typed of what a test may ask of the model of a task, and the version of the task that this is allowed for. */
export interface Allowance {
  /** An edit of the task makes another version, which has to be allowed anew. */
  readonly allowedVersion?: string | undefined;
  readonly maxRequests?: string;
  readonly maxTokens?: string;
}

/** By the ID of the task, so that an edit leaves what is typed. */
export type Allowances = ReadonlyMap<string, Allowance>;

/** A prompt task that a test reaches, with the model that it asks, the ceilings as they are typed or proposed. */
export interface ModelOffer {
  readonly task: NamedTask;
  readonly model: string;
  readonly isAllowed: boolean;
  readonly maxRequests: string;
  readonly maxTokens: string;
  /** What is sent, unless it is not allowed or a ceiling is none. */
  readonly grant?: Grant;
}

const valueOf = (text: string) => {
  const read = jsonObject(text);
  return "value" in read ? read.value : {};
};

/** Why a text is no ceiling, if it is none. */
export function ceilingError(text: string) {
  if (!/^\d+$/.test(text.trim()) || Number(text) === 0) {
    return "Must be a whole number from 1.";
  }
  return Number(text) > Number.MAX_SAFE_INTEGER
    ? "Must be at most " + String(Number.MAX_SAFE_INTEGER) + "."
    : undefined;
}

const proposed = (own: unknown, other: number) =>
  String(typeof own === "number" && ceilingError(String(own)) === undefined ? own : other);

/** The limits that the task sets itself, else as much as a short test needs. */
function proposalFor({ limitsText }: SavedTask) {
  const { maxModelRequests, maxTokens } = valueOf(limitsText);
  return { maxRequests: proposed(maxModelRequests, 50), maxTokens: proposed(maxTokens, 1_000_000) };
}

/** What to ask before a test of this task, or nothing where it names no model, which the check of the test tells. */
export function offerFor(task: NamedTask, allowances: Allowances): ModelOffer[] {
  const { model } = valueOf(task.options);
  const [, provider, name] = typeof model === "string" ? (/^([^/]+)\/(.+)$/.exec(model) ?? []) : [];
  if (typeof model !== "string" || provider === undefined || name === undefined) {
    return [];
  }
  const { taskId, versionId: version } = task;
  const { allowedVersion, ...ceilings } = { ...proposalFor(task), ...allowances.get(taskId) };
  const isAllowed = allowedVersion === version;
  const isGranted = isAllowed && Object.values(ceilings).every(text => ceilingError(text) === undefined);
  const most = { maxRequests: Number(ceilings.maxRequests), maxTokens: Number(ceilings.maxTokens) };
  const grant = isGranted && { grant: { taskId, version, provider, model: name, ...most } };
  return [{ task, model, isAllowed, ...ceilings, ...grant }];
}
