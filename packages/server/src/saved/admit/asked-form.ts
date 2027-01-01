import { closed, json, listOf, type Schema } from "../../durable/frames/parts.js";
import { answers, modelGrant } from "../../durable/frames/saved-run/schema.js";
import { id, target } from "../../durable/frames/saved-run/selectors.js";
import { maxModelGrants } from "../../durable/frames/test-rules.js";

import type { AskedTest } from "./asked.js";

const grants = listOf(modelGrant, "taskId", "version", "provider", "model");

/** The members of what a test is asked for, for its check as for its start. Nothing is named twice. */
export const askedTest = {
  root: id,
  may: closed({
    live: listOf(target, "kind", "id", "tool"),
    modelGrants: { ...grants, maxItems: maxModelGrants },
  }),
  given: { anyOf: [closed({ caseId: id }), closed({ input: json, answers })] },
} satisfies Record<keyof AskedTest, Schema>;
