import type { JsonObject, JournalStep } from "@quasit/core";

import type { FrameBodies, FrameKind } from "../../../dist/durable/frames/kinds.js";
import { sealFrame } from "../../../dist/durable/frames/seal.js";
import { stepNameForm } from "../../../dist/durable/journal/open.js";
import { type StepSubject, stepNames } from "../../../dist/durable/step-name.js";
import { asAdmin } from "../store/admin.ts";

import { builtRing } from "./built-ring.ts";

/** A step as an attempt can have saved it, whatever the others are. */
export interface CraftedStep {
  readonly kind: JournalStep["kind"];
  readonly path: string;
  readonly subject: StepSubject;
  readonly body: object;
}

type Failure = "timeout" | "cancelled" | "provider" | "unavailable";

const at = 1_700_000_000_000;
const chargedBytes = 0;

const failed = (error: Failure) => ({
  status: error === "cancelled" ? ("cancelled" as const) : ("failed" as const),
  error,
  message: `Ended as ${error}`,
});
const succeeded = (output: JsonObject) => ({ status: "succeeded" as const, output });
const outcomeOf = (end: Failure | JsonObject) => (typeof end === "string" ? failed(end) : succeeded(end));

export interface Root {
  readonly target: string;
  readonly revision: string;
  readonly input: JsonObject;
}

/** The steps of a run whose root is this. Each call has the input `{}`, and its path as its alias. */
export function stepsOf(root: Root) {
  const taskAt = (path: string): StepSubject =>
    path === "0" ? root : { alias: path, target: "child", revision: "child", input: {} };
  const leafAt = (path: string): StepSubject => ({ alias: path, target: "own/tool", leaf: true, input: {} });
  const refusedAt = ({ alias, target, revision, leaf }: StepSubject): StepSubject => ({
    ...{ target, refusal: { error: "timeout", message: "Timed out", chargedBytes } },
    ...{ ...(alias && { alias }), ...(revision && { revision }), ...(leaf && { leaf }) },
  });
  const opened = (path: string, subject: StepSubject): CraftedStep => {
    const { target: name, revision, input, refusal } = subject;
    const more = { ...(revision && { revision }), ...(input && { input }), ...(refusal && { timeRefusal: true }) };
    return { kind: "open", path, subject, body: { at, name, driver: "typescript", ...more } };
  };
  const ended = (path: string, subject: StepSubject, end: Failure | JsonObject): CraftedStep => ({
    kind: "result",
    path,
    subject,
    body: { at, ...outcomeOf(end), chargedBytes },
  });
  return {
    task: (path: string) => opened(path, taskAt(path)),
    refusedTask: (path: string) => opened(path, refusedAt(taskAt(path))),
    enter: (path: string): CraftedStep => ({
      kind: "enter",
      path,
      subject: taskAt(path),
      body: { at, deadlineAt: at + 1 },
    }),
    close: (path: string, end: Failure | JsonObject): CraftedStep => {
      const outcome = outcomeOf(end);
      return { kind: "close", path, subject: { ...taskAt(path), outcome }, body: { at, ...outcome } };
    },
    call: (path: string) => opened(path, leafAt(path)),
    refusedCall: (path: string) => opened(path, refusedAt(leafAt(path))),
    result: (path: string, end: Failure | JsonObject) => ended(path, leafAt(path), end),
    refusedResult: (path: string) => ended(path, refusedAt(leafAt(path)), "timeout"),
  };
}

export type Steps = ReturnType<typeof stepsOf>;

/** Save the discovery of a run without sources and these steps after it, in place of all that it has saved. */
export async function saveSteps(database: string, id: string, steps: Readonly<Record<number, CraftedStep>>) {
  await asAdmin("DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1", database, [id]);
  await save(database, id, {
    ...{ position: 0, name: stepNameForm.discovery, path: "0" },
    ...{ kind: "discovery", body: { at, listing: [] } },
  });
  const nameOf = stepNames({ keys: builtRing, keyId: "fake", lineage: id, maxBytes: 1_000_000 });
  const { epoch, protocol } = stepNameForm;
  for (const [position, { kind, path, subject, body }] of Object.entries(steps)) {
    const name = nameOf({ epoch, protocol, kind, path, subject });
    await save(database, id, { position: Number(position), name, path, kind, body });
  }
}

interface Saved {
  readonly position: number;
  readonly name: string;
  readonly path: string;
  readonly kind: FrameKind;
  readonly body: object;
}

/** As the library stores the text that a step answers. */
async function save(database: string, id: string, { position, name, path, kind, body }: Saved) {
  const sealing = { keys: builtRing, lineage: id, maxBytes: 1_000_000 };
  const head = { kind, path, operation: { position, name } };
  const sealed = await sealFrame(head, body as FrameBodies[typeof kind], sealing);
  await asAdmin(
    `INSERT INTO dbos.operation_outputs
      (workflow_uuid, function_id, function_name, output, serialization, application_name)
      VALUES ($1, $2, $3, $4, 'js_superjson', 'quasit')`,
    database,
    [id, position, name, JSON.stringify({ json: sealed, __dbos_serializer: "superjson" })],
  );
}
