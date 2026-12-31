import type { JsonObject } from "@quasit/core";

import type { CheckJob, Interface, KnownBuiltin, KnownConnection } from "../../../src/saved/check/job.js";
import { linksIn } from "../../../src/saved/check/read/links.js";
import type { ExplicitScope, SaveScope } from "../../../src/saved/check/queue.js";
import type { SubjectTask } from "../../../src/saved/check/subject.js";
import type { LinkedBinding } from "../../../src/saved/link/target.js";
import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { preparationAbis } from "../../../src/saved/prepare/product.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { caseDigest, encodeCase, encodeTask, type StoredCase, taskDigest } from "../../../src/saved/save/authored.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";
import { taskFormats } from "../../../src/server/drivers.js";

import { plainContract } from "./contract.js";
import { id, plainCase, version } from "./saving.js";

export interface GivenTask {
  readonly source?: string;
  readonly driver?: "typescript" | "inference";
  readonly input?: JsonObject;
  readonly output?: JsonObject;
  readonly tools?: readonly LinkedBinding[];
}

export interface GivenCase extends Partial<Omit<StoredCase, "name" | "taskId">> {
  readonly of: string;
}

export interface GivenSelection {
  readonly tasks: Readonly<Record<string, GivenTask>>;
  readonly cases?: Readonly<Record<string, GivenCase>>;
  readonly scope?: SaveScope | ExplicitScope;
  readonly builtins?: readonly KnownBuiltin[];
  readonly connections?: readonly KnownConnection[];
}

/** An object that has to have these members, and no other. */
export const objectOf = (properties: Readonly<Record<string, string>>): JsonObject => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(properties).map(([name, type]) => [name, { type }])),
  required: Object.keys(properties),
  additionalProperties: false,
});

export const interfaceOf = (input: JsonObject, output: JsonObject): Interface => ({ description: "", input, output });

type Pins = Pick<LinkedBinding, "with" | "expected" | "revision">;

export const callOf = (target: LinkedBinding["link"]["target"], pins: Pins = {}, alias = "callee"): LinkedBinding => ({
  alias,
  link: { spelling: "as it was called", target },
  ...pins,
});

export const taskCall = (name: string, pins?: Pins, alias?: string) =>
  callOf({ kind: "task", id: id(name) }, pins, alias);

export const toolCall = (connection: string, tool: string, pins?: Pins, alias?: string) =>
  callOf({ kind: "connection", id: id(connection), tool }, pins, alias);

const inferenceOptions = '{"model":"a/b"}';

function storedTask(name: string, given: GivenTask) {
  const { source = "export default () => ({});\n", driver = "typescript", tools = [], input, output } = given;
  const fields = {
    ...{ name, driver, source, tools, ...plainContract },
    options: driver === "inference" ? inferenceOptions : "{}",
    ...(input && { inputSchemaText: JSON.stringify(input) }),
    ...(output && { outputSchemaText: JSON.stringify(output) }),
  };
  const authored = encodeTask(fields);
  const digest = taskDigest(fields);
  const abi = preparationAbis[driver];
  const request = { taskId: id(name), versionId: version(`${name}-v1`), name, driver, authoredDigest: digest, abi };
  const outcome = prepareTask({ ...request, authored }, taskFormats, preparationLimits);
  const product = outcome.state === "prepared" ? outcome : undefined;
  const diagnostic = outcome.state === "refused" ? Buffer.from(JSON.stringify(outcome.diagnostic)) : null;
  const member = { id: id(name), name, version: request.versionId, digest, driver, abi };
  const calls = linksIn(authored, member)?.calls ?? null;
  const subject: SubjectTask = { ...member, product: product?.digest ?? null, calls };
  return { subject, record: { id: id(name), authored, product: product?.bytes ?? null, diagnostic } };
}

function storedCase(name: string, { of: owner, ...given }: GivenCase) {
  const authored = encodeCase({ ...plainCase, ...given, name, taskId: id(owner) });
  const member = { id: name, taskId: id(owner), name, version: version(`${name}-v1`), digest: caseDigest(authored) };
  return { subject: member, record: { id: name, authored } };
}

/** A check of tasks and cases, each under its name as its ID, with all that a server would send for it. */
export function selection(given: GivenSelection): CheckJob {
  const { scope = { kind: "review" }, builtins = [], connections = [] } = given;
  const tasks = Object.entries(given.tasks).map(([name, task]) => storedTask(name, task));
  const cases = Object.entries(given.cases ?? {}).map(([name, one]) => storedCase(name, one));
  const members = { tasks: tasks.map(({ subject }) => subject), cases: cases.map(({ subject }) => subject) };
  const execution = { attemptId: "attempt", snapshotId: "s1", contextId: "x1", scope };
  return {
    subject: { ...execution, ...members, membershipDigest: membershipDigest(members) },
    builtins,
    connections,
    tasks: tasks.map(({ record }) => record),
    cases: cases.map(({ record }) => record),
  };
}
