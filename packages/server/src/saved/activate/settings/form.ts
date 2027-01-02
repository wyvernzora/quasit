import { createHash } from "node:crypto";

import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, type Json, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

import { encodeJson } from "../../../durable/encode-json.js";
import type { PollProducer, ScheduleProducer } from "../../changes/automation.js";
import type { Digest } from "../../identity/ids.js";
import type { Named } from "../../link/members.js";
import { orderedLimits } from "../../prepare/contract.js";
import { sortedById } from "../../save/membership.js";

import { settingsSchema } from "./schema.js";

/** What starts an automation, its defaults spelled out. A source is a task, by its ID. */
export type SavedProducer = ScheduleProducer | Omit<PollProducer, "closure">;

export interface SavedAutomation {
  /** It stays the same whatever else of the automation changes. */
  readonly id: string;
  readonly name: string;
  /**
   * The one set that it is in, or null for the default set, as one that is gone is. Nothing that it does goes by it.
   */
  readonly setId: string | null;
  readonly enabled: boolean;
  /** The task it starts, by its ID. */
  readonly taskId: string;
  readonly producer: SavedProducer;
  readonly input: JsonObject;
  readonly overlap: boolean;
}

/** A value that is kept apart from the settings, and whose it is. */
export interface SavedKey {
  /** The name that the value is kept under. */
  readonly secret: string;
  /**
   * Whose credential it is, in the operator's own words, or null where that is not known. It is the same for every
   * connection and provider with this secret, and none whose account is not known may be used.
   */
  readonly account: string | null;
}

export interface SavedCredential extends SavedKey {
  readonly header: string;
}

export interface SavedConnection extends Named {
  readonly driver: string;
  /** Where it leads, by the rules of its driver. */
  readonly address: string;
  readonly auth: SavedCredential | null;
  /** The tools that tasks may call, by the names that the connection's own server gives them. */
  readonly tools: "all" | readonly string[];
}

export interface SavedModel {
  /** The provider's name of it. A task writes the ID of the provider and a slash before it. */
  readonly id: string;
  readonly contextTokens: number;
  readonly outputTokens: number;
  readonly reasoning: boolean;
}

/** A provider of models that is given a key of the operator. */
export interface SavedProvider {
  readonly id: string;
  /** Null for one that the inference driver knows, which then knows its models too. */
  readonly address: string | null;
  readonly models: readonly SavedModel[];
  readonly auth: SavedKey;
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
  readonly automations: readonly SavedAutomation[];
  readonly connections: readonly SavedConnection[];
  readonly providers: readonly SavedProvider[];
  readonly server: SavedServer;
}

/** Settings as they are stored. */
export interface SettingsBytes {
  readonly bytes: Uint8Array;
  /** The SHA-256 of the bytes. */
  readonly digest: Digest;
}

/** Change it whenever the form of what `encodeSettings` writes changes, and go on to read the forms before it. */
const formVersion = 2;

/** The most bytes that settings may have. They are read and compared whole for each change of them. */
export const maxSettingsBytes = 1_048_576;

/** What an installation starts with. It is stored as no bytes at all. */
export const emptySettings: SavedSettings = {
  automations: [],
  connections: [],
  providers: [],
  server: { limits: {}, captureConversation: false, maxSessions: null, failureTaskId: null },
};

const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") as Digest;

export const emptySettingsDigest = digestOf(new Uint8Array());

const producerText = (producer: SavedProducer): JsonObject =>
  producer.kind === "schedule"
    ? { kind: producer.kind, cron: producer.cron, timezone: producer.timezone }
    : { kind: producer.kind, taskId: producer.taskId, everyMs: producer.everyMs, settings: producer.settings };

const automationText = ({
  id,
  name,
  setId,
  enabled,
  taskId,
  producer,
  input,
  overlap,
}: SavedAutomation): JsonObject => ({
  ...{ id, name, setId, enabled, taskId },
  ...{ producer: producerText(producer), input, overlap },
});

const connectionText = ({ id, name, driver, address, auth, tools }: SavedConnection): JsonObject => ({
  ...{ id, name, driver, address },
  auth: auth && { header: auth.header, secret: auth.secret, account: auth.account },
  tools: tools === "all" ? tools : [...new Set(tools)].sort(),
});

const modelText = ({ id, contextTokens, outputTokens, reasoning }: SavedModel): JsonObject => ({
  ...{ id, contextTokens, outputTokens, reasoning },
});

const providerText = ({ id, address, models, auth }: SavedProvider): JsonObject => ({
  ...{ id, address, models: sortedById(models).map(modelText) },
  auth: { secret: auth.secret, account: auth.account },
});

function serverText({ limits, captureConversation, maxSessions, failureTaskId }: SavedServer): JsonObject {
  return { limits: orderedLimits(limits), captureConversation, maxSessions, failureTaskId };
}

/** Whether two members of settings are the same, which they are if they are stored in the same text. */
const sameBy =
  <Member>(textOf: (member: Member) => JsonObject) =>
  (one: Member, other: Member) =>
    encodeJson(textOf(one), maxSettingsBytes) === encodeJson(textOf(other), maxSettingsBytes);

export const sameAutomation = sameBy(automationText);
export const sameConnection = sameBy(connectionText);
export const sameProvider = sameBy(providerText);
export const sameServer = sameBy(serverText);

/**
 * The UTF-8 of JSON text with the fields in one order and the lists sorted, so that equal settings have equal bytes. The
 * keys of a fixed input stay in the order in which they were given, since a task can tell them apart. Throws a
 * `RecordRefusal` for settings that are too large.
 */
export function encodeSettings({ automations, connections, providers, server }: SavedSettings): SettingsBytes {
  const text: Json = {
    form: formVersion,
    workflows: sortedById(automations).map(automationText),
    connections: sortedById(connections).map(connectionText),
    // Left out without any, so that settings from before there were providers keep their bytes.
    ...(providers.length > 0 && { providers: sortedById(providers).map(providerText) }),
    server: serverText(server),
  };
  const bytes = new Uint8Array(Buffer.from(encodeJson(text, maxSettingsBytes)));
  return { bytes, digest: digestOf(bytes) };
}

/** The names that settings are stored by. Their digest covers them, so they stay whatever else has another name. */
interface StoredSettings extends Pick<SavedSettings, "connections" | "server"> {
  readonly form: number;
  readonly workflows: readonly SavedAutomation[];
  readonly providers?: readonly SavedProvider[];
}

const hasForm = new Ajv2020().compile<StoredSettings>(settingsSchema);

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
  const { workflows: storedAutomations, connections, providers = [], server } = stored;
  return { automations: storedAutomations, connections, providers, server };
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
