import type { Json } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import type { SelectedCase } from "../../durable/admission/selectors.js";
import { encodeJson } from "../../durable/encode-json.js";
import { maxEnvelopeBytes } from "../../durable/frames/envelope.js";
import type { GivenAnswer } from "../../durable/frames/saved-run/body.js";
import type { TestContext } from "../check/context.js";
import type { Digest } from "../identity/ids.js";
import type { Target } from "../link/target.js";

import type { SavedModelGrant, TestMay } from "./asked.js";

const textOf = (value: Json) => encodeJson(value, maxEnvelopeBytes);

/** In an order that only what the items say decides. */
function ordered(items: readonly Json[]) {
  const texts = items.map(item => ({ item, bytes: Buffer.from(textOf(item)) }));
  return texts.sort((one, other) => Buffer.compare(one.bytes, other.bytes)).map(({ item }) => item);
}

const targetText = (target: Target): Json =>
  target.kind === "connection"
    ? { kind: target.kind, id: target.id, tool: target.tool }
    : { kind: target.kind, id: target.id };

const grantText = ({ taskId, version, provider, model, maxRequests, maxTokens }: SavedModelGrant): Json => ({
  ...{ taskId, version, provider, model, maxRequests, maxTokens },
});

const answerText = (answer: GivenAnswer): Json => ({
  ...{ target: targetText(answer.target), kind: answer.kind },
  ...(answer.kind === "recorded" && { input: answer.input }),
  output: answer.output,
});

const fixtureText = (given: SelectedCase | readonly GivenAnswer[]): Json =>
  "version" in given ? ["case", given.id, given.version, given.digest] : ["given", given.map(answerText)];

/**
 * What tells one test from another in the context of its check: what it may really do, in any order, and the saved case
 * or the answers that it is given, in the order in which they are looked through.
 */
export const testDigests = (
  { live, modelGrants }: TestMay,
  given: SelectedCase | readonly GivenAnswer[],
): TestContext => ({
  permissions: digestOf(
    textOf(["quasit test permissions", 1, ordered(live.map(targetText)), ordered(modelGrants.map(grantText))]),
  ) as Digest,
  fixtures: digestOf(textOf(["quasit test fixtures", 1, fixtureText(given)])) as Digest,
});
