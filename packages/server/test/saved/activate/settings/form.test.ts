import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import {
  decodeSettings,
  emptySettings,
  emptySettingsDigest,
  encodeSettings,
  maxSettingsBytes,
  type SavedSettings,
} from "../../../../src/saved/activate/settings/form.js";
import type { Digest } from "../../../../src/saved/identity/ids.js";
import { httpConnection, ownProvider, scheduledAutomation, settingsOf } from "../../../support/saved/operating.js";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") as Digest;

const polled = scheduledAutomation("w2", "target", {
  setId: "mail",
  producer: { kind: "poll", taskId: "source", everyMs: 60_000, settings: { since: -0 } },
  input: { b: 1, a: [-0, 1.5] },
});
const settings = settingsOf({
  automations: [polled, scheduledAutomation("w1", "target")],
  connections: [httpConnection("c1", { tools: ["request"] })],
  server: { limits: { maxDepth: 3, timeoutMs: 5 }, captureConversation: true, maxSessions: 2, failureTaskId: "t" },
});

it("reads settings back as they were, the sign of a zero and the order of an input's keys included", () => {
  const read = decodeSettings(encodeSettings(settings));
  expect(read.automations.map(({ id }) => id)).toEqual(["w1", "w2"]);
  const input = read.automations[1]?.input;
  expect(Object.keys(input ?? {})).toEqual(["b", "a"]);
  expect(Object.is((input?.a as number[])[0], -0)).toBe(true);
  expect({ ...read, automations: read.automations.toReversed() }).toEqual(settings);
});

it("writes the same bytes for the same settings in another order", () => {
  const { bytes, digest } = encodeSettings(settings);
  const reordered: SavedSettings = {
    server: { ...settings.server, limits: { timeoutMs: 5, maxDepth: 3 } },
    connections: settings.connections,
    providers: settings.providers,
    automations: settings.automations.toReversed(),
  };
  expect(Buffer.compare(encodeSettings(reordered).bytes, bytes)).toBe(0);
  expect(digest).toBe(sha256(bytes));
  // Written out, since whatever is stored has these very bytes.
  expect(Buffer.from(encodeSettings(emptySettings).bytes).toString()).toBe(
    '{"form":2,"workflows":[],"connections":[],"server":{"limits":{},"captureConversation":false,"maxSessions":null,"failureTaskId":null}}',
  );
});

it("keeps the names that settings are stored by, with which an earlier release wrote these", () => {
  const scheduled = [scheduledAutomation("w1", "t1", { name: "daily" })];
  const text =
    '{"form":2,"workflows":[{"id":"w1","name":"daily","setId":null,"enabled":true,"taskId":"t1","producer":{"kind":"schedule","cron":"0 8 * * *","timezone":"UTC"},"input":{},"overlap":false}],"connections":[],"server":{"limits":{},"captureConversation":false,"maxSessions":null,"failureTaskId":null}}';
  const stored = { bytes: Buffer.from(text), digest: sha256(Buffer.from(text)) };
  expect(Buffer.from(encodeSettings(settingsOf({ automations: scheduled })).bytes).toString()).toBe(text);
  const read = decodeSettings(stored);
  expect(read.automations).toEqual(scheduled);
  expect(encodeSettings(read).digest).toBe(stored.digest);
});

it("stores a provider by the name of its secret, in the same bytes for its models in another order", () => {
  const [model] = ownProvider("litellm").models;
  const models = [
    { ...model, id: "b" },
    { ...model, id: "a" },
  ] as SavedSettings["providers"][number]["models"];
  const known = ownProvider("openai", { address: null, models: [] });
  const providers = [known, ownProvider("litellm", { models })];
  const stored = encodeSettings(settingsOf({ providers }));
  expect(Buffer.from(stored.bytes).toString()).toContain(
    '"connections":[],"providers":[{"id":"litellm","address":"https://litellm.example.test/v1","models":[{"id":"a","contextTokens":128000,"outputTokens":16000,"reasoning":false},{"id":"b","contextTokens":128000,"outputTokens":16000,"reasoning":false}],"auth":{"secret":"provider-litellm","account":"billing"}},{"id":"openai","address":null,"models":[],"auth":{"secret":"provider-openai","account":"billing"}}],"server":',
  );
  const sorted = [ownProvider("litellm", { models: models.toReversed() }), known];
  expect(decodeSettings(stored).providers).toEqual(sorted);
  expect(encodeSettings(settingsOf({ providers: sorted })).digest).toBe(stored.digest);
});

it("reads the settings that an installation starts with", () => {
  expect(decodeSettings({ bytes: new Uint8Array(), digest: emptySettingsDigest })).toEqual(emptySettings);
});

it("refuses bytes of another digest, form or field without a word of them", () => {
  const { bytes } = encodeSettings(settings);
  const text = Buffer.from(bytes).toString();
  const others = [
    ...[text.replace('"form":2', '"form":1'), text.replace('"form":2', '"form":2,"more":1'), "{", "null"],
    text.replace('"captureConversation":true,', ""),
  ];
  const given = others.map(other => ({ bytes: Buffer.from(other), digest: sha256(Buffer.from(other)) }));
  for (const stored of [{ bytes, digest: emptySettingsDigest }, ...given]) {
    expect(() => decodeSettings(stored)).toThrow(/^Saved settings cannot be read$/);
  }
});

it("refuses settings that are too large", () => {
  const large = scheduledAutomation("w1", "target", { input: { text: "x".repeat(maxSettingsBytes) } });
  expect(() => encodeSettings(settingsOf({ automations: [large] }))).toThrow(
    expect.objectContaining({ code: "record_too_large" }),
  );
});
