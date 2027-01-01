import type {
  AdmissionBasis,
  RunSelectors,
  SelectedBinding,
  SelectedCase,
  SelectedTask,
} from "../../admission/selectors.js";
import { closed, listOf, type Schema, sha256, tagged, text } from "../parts.js";

/** In code points: as long as an operator can name one, and short enough for an index of Postgres. */
export const maxIdLength = 200;
export const id = { ...text, minLength: 1, maxLength: maxIdLength, pattern: "^[^\\u0000]+$" };
const name = { ...text, minLength: 1 };

export const orNull = (schema: Schema) => ({ anyOf: [schema, { type: "null" }] });

export const target = tagged("kind", [
  closed({ kind: { enum: ["task", "builtin"] }, id }),
  closed({ kind: { const: "connection" }, id, tool: name }),
]);

const binding = closed({ alias: text, target, name, allowed: { type: "boolean" } } satisfies Record<
  keyof SelectedBinding,
  Schema
>);

const task = closed({
  ...{ id, version: id, name, driver: name },
  ...{ authored: sha256, abi: name, product: sha256 },
  bindings: { type: "array", items: binding },
} satisfies Record<keyof SelectedTask, Schema>);

const selectedCase = closed({ id, taskId: id, version: id, digest: sha256 } satisfies Record<
  keyof SelectedCase,
  Schema
>);

const basis = tagged("kind", [
  closed({ kind: { const: "live" }, activationId: id }),
  closed({
    ...{ kind: { const: "test" }, permissions: sha256, fixtures: sha256 },
    case: orNull(selectedCase),
  } satisfies Record<keyof Extract<AdmissionBasis, { kind: "test" }>, Schema>),
]);

/** The one form that selectors have, wherever they are kept. */
export const selectors = {
  ...closed({
    form: { const: 1 },
    epoch: name,
    origin: { enum: ["request", "trigger", "failure"] },
    basis,
    settings: closed({ id, digest: sha256 }),
    snapshot: closed({ id, membershipDigest: sha256 }),
    validation: closed({ id, checksum: sha256 }),
    root: id,
    tasks: { ...listOf(task, "id"), minItems: 1 },
  } satisfies Record<keyof RunSelectors, Schema>),
  rootFirst: true,
};

/** The keyword of `selectors`, for Ajv. */
export const rootFirst = {
  keyword: "rootFirst",
  type: "object",
  schemaType: "boolean",
  validate: (_: boolean, { root, tasks }: RunSelectors) => tasks[0]?.id === root,
} as const;
