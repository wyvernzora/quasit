import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { list, object } from "../answer.js";
import type { ReviewScope, TestedMembers } from "../queue.js";
import type { CheckSubject } from "../subject.js";

import type { CheckEvidence } from "./evidence.js";

/** Change it whenever the form of what is written changes, and go on to read the forms before it. */
const formVersion = 3;

const text = { type: "string" };
const digest = { type: "string", pattern: "^[0-9a-f]{64}$" };
const time = { type: "integer", minimum: 0 };
const named = { id: text, name: text };

/** An attempt at a save proves nothing, so it has no form here. */
const scope = {
  oneOf: [
    object({ kind: { const: "review" } }),
    object({ kind: { const: "test" }, root: text, caseId: text }, "caseId"),
  ],
};
const task = object({
  ...{ id: text, version: text, digest, driver: text, abi: text },
  product: { anyOf: [digest, { type: "null" }] },
  calls: { anyOf: [list(text), { type: "null" }] },
});
const subject = object({
  ...{ attemptId: text, snapshotId: text, contextId: text, scope, membershipDigest: digest },
  tasks: list(task),
  cases: list(object({ ...named, taskId: text, version: text, digest })),
});
const context = object(
  {
    settings: object({ id: text, digest: text }),
    generations: object({ policy: text, permissions: text, credentials: text, builtins: text }),
    builtins: list(object(named)),
    connections: list(object({ id: text, destination: text, contracts: text })),
    test: object({ permissions: digest, fixtures: digest }),
  },
  "test",
);
const outstanding = object({
  ...{ taskId: text, alias: text, connection: text, tool: text, contract: digest },
  basis: { enum: ["pinned", "same destination"] },
});

const evidence = object({
  ...{ subject, subjectDigest: digest, checkersVersion: time, context },
  ...{ outstanding: list(outstanding), checkedAt: time, expiresAt: time, checksum: digest },
});

interface StoredSubject extends Omit<CheckSubject, "scope"> {
  readonly scope: TestedMembers | ReviewScope;
}

/** What a test may do is written once, in the context. */
interface StoredEvidence {
  readonly form: typeof formVersion;
  readonly evidence: Omit<CheckEvidence, "subject"> & { readonly subject: StoredSubject };
}

const hasForm = new Ajv2020().compile<StoredEvidence>(object({ form: { const: formVersion }, evidence }));

const namesItsRules = ({ subject: { scope: ofScope }, context: { test } }: StoredEvidence["evidence"]) =>
  (ofScope.kind === "test") === (test !== undefined);

/** What has the fields of the form and no others, and names the rules of a test for a test alone. */
function requireForm(stored: unknown): StoredEvidence {
  if (!hasForm(stored) || !namesItsRules(stored.evidence)) {
    throw new QuasitError(codes.internal, "The evidence of a check has another form");
  }
  return stored;
}

function asWritten({ subject, ...others }: CheckEvidence) {
  const { scope: made } = subject;
  if (made.kind !== "test") {
    return { ...others, subject };
  }
  const { kind, root, caseId } = made;
  return { ...others, subject: { ...subject, scope: { kind, root, ...(caseId !== undefined && { caseId }) } } };
}

function asMade({ evidence }: StoredEvidence): CheckEvidence {
  const { scope } = evidence.subject;
  const { test } = evidence.context;
  // `requireForm` has seen that a test has both.
  const made = scope.kind === "test" && test ? { ...scope, test } : ({ kind: "review" } as const);
  return { ...evidence, subject: { ...evidence.subject, scope: made } };
}

/**
 * Evidence as the UTF-8 of its JSON text, beside the version of this form, which is no concern of the checkers' version
 * in it. It holds no credential, no error of a provider and nothing that allows anything.
 */
export const evidenceCodec = {
  // Checked too, so that nothing is stored that nobody could read or that a host put into the context beside its fields.
  encode: (given: CheckEvidence): Uint8Array =>
    Buffer.from(JSON.stringify(requireForm({ form: formVersion, evidence: asWritten(given) }))),
  /** Reads every form that was ever stored, since evidence can be behind what is live, and throws for any other bytes. */
  decode: (bytes: Uint8Array): CheckEvidence =>
    asMade(requireForm(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)))),
};
