import type { JsonObject, TestPlan } from "@quasit/core";

/** At most this many answers in all and UTF-8 bytes in a target's name. */
const testPlanLimits = { maxAnswers: 10000, maxNameBytes: 1024 } as const;

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON Pointer to a member of the body, which a refusal names. */
export const pointer = (...path: (string | number)[]) =>
  path.map(part => "/" + String(part).replaceAll("~", "~0").replaceAll("/", "~1")).join("");

const overlong = (target: string) => Buffer.byteLength(target) > testPlanLimits.maxNameBytes;

/**
 * The member at fault, as a JSON Pointer, of a test plan that breaks a rule the API document's schema cannot state: the
 * bytes of a target, the answers in all and the one answer without `input` a target may have.
 */
export function testPlanFault({ live = [], answers = {} }: TestPlan = {}) {
  const grant = live.findIndex(overlong);
  return grant === -1 ? answersFault(answers) : pointer("test", "live", grant);
}

function answersFault(answers: NonNullable<TestPlan["answers"]>) {
  let count = 0;
  for (const [target, entries] of Object.entries(answers)) {
    if (overlong(target)) {
      return pointer("test", "answers", target);
    }
    const [, second] = entries.flatMap(({ input }, index) => (input === undefined ? [index] : []));
    if (second !== undefined) {
      return pointer("test", "answers", target, second);
    }
    count += entries.length;
    if (count > testPlanLimits.maxAnswers) {
      return pointer("test", "answers");
    }
  }
  return undefined;
}
