import { limitsFor } from "@quasit/core";

import type { RunSelectors } from "../../../dist/durable/admission/selectors.js";
import type { SavedRunBody } from "../../../dist/durable/frames/saved-run/body.js";
import type { Digest, ObjectId, VersionId } from "../../../dist/saved/identity/ids.js";

const digest = (digit: string) => digit.repeat(64) as Digest;
const root = "t1" as ObjectId;

/** Selectors of no stored version, for what only compares or seals them. */
export const madeUpSelectors: RunSelectors = {
  form: 1,
  epoch: "engine-retained",
  origin: "request",
  basis: { kind: "live", activationId: "a1" },
  settings: { id: "s1", digest: digest("4") },
  snapshot: { id: "d1", membershipDigest: digest("5") },
  validation: { id: "e1", checksum: digest("6") },
  root,
  tasks: [
    {
      id: root,
      version: "v1" as VersionId,
      name: "greet",
      driver: "typescript",
      authored: digest("7"),
      abi: "typescript-2",
      product: digest("8"),
      bindings: [],
    },
  ],
};

/** What a run of these selectors could be given. */
export const liveBody: SavedRunBody = {
  selectors: madeUpSelectors,
  authorities: [
    { kind: "connection", subjectId: "b", generation: "1" },
    { kind: "connection", subjectId: "é", generation: "9223372036854775807" },
    { kind: "grant", subjectId: '["b",null]', generation: "2" },
  ],
  workflow: null,
  start: { kind: "request" },
  input: {},
  limits: limitsFor(),
  tools: [],
  test: null,
};

const replayed = { id: "c1", taskId: root, version: "c1-v1" as VersionId, digest: digest("3") };
const ofTest = { kind: "test", permissions: digest("1"), fixtures: digest("2"), case: replayed } as const;

/** What a test of a saved case could be given. */
export const testBody: SavedRunBody = {
  ...liveBody,
  selectors: { ...madeUpSelectors, basis: ofTest },
  authorities: [],
  start: { kind: "test" },
  input: null,
  test: {
    answers: null,
    modelGrants: [
      { taskId: root, version: "v1" as VersionId, provider: "a", model: "b", maxRequests: 1, maxTokens: 10 },
    ],
  },
};
