import { createHash } from "node:crypto";

import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, type Json, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

import { encodeJson } from "../../../durable/encode-json.js";
import type { PollProducer, ScheduleProducer } from "../../changes/workflow.js";
import type { Digest } from "../../identity/ids.js";
import type { Named } from "../../link/members.js";
import { sortedById } from "../../save/membership.js";

import { settingsSchema } from "./schema.js";

/** What starts a workflow, its defaults spelled out. A source is a task, by its ID. */
export type SavedProducer = ScheduleProducer | Omit<PollProducer, "closure">;

export interface SavedWorkflow {
  /** It stays the same whatever else of the workflow changes. */
  readonly id: string;
  readonly name: string;
  readonly folder: string | null;
  readonly enabled: boolean;
  /** The task it starts, by its ID. */
  readonly taskId: string;
  readonly producer: SavedProducer;
  readonly input: JsonObject;
  readonly overlap: boolean;
}

export interface SavedCredential {
  readonly header: string;
  /** The name that the value is kept under. */
  readonly secret: string;
  /**
   * Whose credential it is, in the operator's own words, or null where that is not known. It is the same for every
   * connection with this secret, and a connection whose account is not known may not be used.
   */
  readonly account: string | null;
}

export interface SavedConnection extends Named {
  readonly driver: string;
  /** Where it leads, by the rules of its driver. */
  readonly address: string;
  readonly auth: SavedCredential | null;
  /** The tools that tasks may call, by the names that the connection's own server gives them. */
  readonly tools: "all" | readonly string[];
}

/** The rules for every run. */
export interface SavedServer {
  /** One that is left out has the default of the host. */
  readonly limits: Readonly<Partial<TaskLimits>>;
  readonly captureConversation: boolean;
  /** Null for the default of the inference driver. */
  readonly maxSessions: number | null;
  /** The task that is run to report a failure, by its ID. */
  readonly failureTaskId: string | null;
}

/** All that an operator decides about one installation but the values of its secrets, which are never a part of it. */
export interface SavedSettings {
  readonly workflows: readonly SavedWorkflow[];
  readonly connections: readonly SavedConnection[];
  readonly server: SavedServer;
}

/** Settings as they are stored. */
export interface SettingsBytes {
  readonly bytes: Uint8Array;
  /** The SHA-256 of the bytes. */
  readonly digest: Digest;
}

/** Change it whenever the form of what `encodeSettings` writes changes, and go on to read the forms before it. */
const formVersion = 1;

/** The most bytes that settings may have. They are read and compared whole for each change of them. */
export const maxSettingsBytes = 1_048_576;

/** What an installation starts with. It is stored as no bytes at all. */
export const emptySettings: SavedSettings = {
  workflows: [],
  connections: [],
  server: { limits: {}, captureConversation: false, maxSessions: null, failureTaskId: null },
};

const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") as Digest;

export const emptySettingsDigest = digestOf(new Uint8Array());

const limitNames = [
  ...(["timeoutMs", "maxDepth", "maxConcurrency", "maxToolCalls"] as const),
  ...(["maxModelRequests", "maxTokens", "maxBytes"] as const),
] satisfies (keyof TaskLimits)[];

const producerText = (producer: SavedProducer): JsonObject =>
  producer.kind === "schedule"
    ? { kind: producer.kind, cron: producer.cron, timezone: producer.timezone }
    : { kind: producer.kind, taskId: producer.taskId, everyMs: producer.everyMs, settings: producer.settings };

const workflowText = ({ id, name, folder, enabled, taskId, producer, input, overlap }: SavedWorkflow): JsonObject => ({
  ...{ id, name, folder, enabled, taskId },
  ...{ producer: producerText(producer), input, overlap },
});

const connectionText = ({ id, name, driver, address, auth, tools }: SavedConnection): JsonObject => ({
  ...{ id, name, driver, address },
  auth: auth && { header: auth.header, secret: auth.secret, account: auth.account },
  tools: tools === "all" ? tools : [...new Set(tools)].sort(),
});

function serverText({ limits, captureConversation, maxSessions, failureTaskId }: SavedServer): JsonObject {
  const given = limitNames.flatMap(name => (limits[name] === undefined ? [] : [[name, limits[name]] as const]));
  return { limits: Object.fromEntries(given), captureConversation, maxSessions, failureTaskId };
}

/** Whether two members of settings are the same, which they are if they are stored in the same text. */
const sameBy =
  <Member>(textOf: (member: Member) => JsonObject) =>
  (one: Member, other: Member) =>
    encodeJson(textOf(one), maxSettingsBytes) === encodeJson(textOf(other), maxSettingsBytes);

export const sameWorkflow = sameBy(workflowText);
export const sameConnection = sameBy(connectionText);
export const sameServer = sameBy(serverText);

/**
 * The UTF-8 of JSON text with the fields in one order and the lists sorted, so that equal settings have equal bytes. The
 * keys of a fixed input stay in the order in which they were given, since a task can tell them apart. Throws a
 * `RecordRefusal` for settings that are too large.
 */
export function encodeSettings({ workflows, connections, server }: SavedSettings): SettingsBytes {
  const text: Json = {
    form: formVersion,
    workflows: sortedById(workflows).map(workflowText),
    connections: sortedById(connections).map(connectionText),
    server: serverText(server),
  };
  const bytes = new Uint8Array(Buffer.from(encodeJson(text, maxSettingsBytes)));
  return { bytes, digest: digestOf(bytes) };
}

const hasForm = new Ajv2020().compile<SavedSettings & { readonly form: number }>(settingsSchema);

function readSettings({ bytes, digest }: SettingsBytes): SavedSettings | undefined {
  if (digestOf(bytes) !== digest) {
    return undefined;
  }
  if (bytes.length === 0) {
    return emptySettings;
  }
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!hasForm(stored)) {
    return undefined;
  }
  const { workflows, connections, server } = stored;
  return { workflows, connections, server };
}

/** The settings that were stored. Throws for bytes that are not theirs, and tells nothing of what it found. */
export function decodeSettings(stored: SettingsBytes): SavedSettings {
  let settings;
  try {
    settings = readSettings(stored);
  } catch {
    settings = undefined;
  }
  if (!settings) {
    throw new QuasitError(codes.internal, "Saved settings cannot be read");
  }
  return settings;
}
