import { closed, json } from "./parts.js";

/** One name, exactly. A pattern such as `kv/*` is none, so that a run holds each thing that it may do by its name. */
export const exactName = { type: "string", minLength: 1, maxLength: 1024, pattern: "^[^*]+$" };

const answers = {
  type: "array",
  items: closed({ output: json }, { input: json }),
  // At most one of them answers any input.
  contains: { type: "object", properties: { input: false } },
  minContains: 0,
  maxContains: 1,
};

/** What a test run does with its calls. */
export const testRules = closed({
  live: { type: "array", items: exactName },
  answers: { type: "object", propertyNames: exactName, additionalProperties: answers },
});
