import type { Answer, JsonObject, TestPlan } from "@quasit/core";

/** At most this many `live` targets, answers in all and UTF-8 bytes in a target's name. */
export const testPlanLimits = { maxLive: 1024, maxAnswers: 10000, maxNameBytes: 1024 } as const;

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON Pointer to a member of the body, which a refusal names. */
const pointer = (...path: (string | number)[]) =>
  path.map(part => "/" + String(part).replaceAll("~", "~0").replaceAll("/", "~1")).join("");

/** A target as a manifest names one: segments of text without controls or `*`, joined by `/`. */
function isName(value: unknown): value is string {
  if (typeof value !== "string" || !value.isWellFormed() || /[\p{Cc}*]/u.test(value)) {
    return false;
  }
  return Buffer.byteLength(value) <= testPlanLimits.maxNameBytes && value.split("/").every(part => part !== "");
}

/** An exact target or `<prefix>/*`, as a mount's grants are written, of at most the bytes of a name in all. */
const isGrant = (value: unknown) =>
  isName(value) ||
  (typeof value === "string" &&
    value.endsWith("/*") &&
    isName(value.slice(0, -2)) &&
    Buffer.byteLength(value) <= testPlanLimits.maxNameBytes);

type Parsed = { plan: TestPlan } | { member: string };

/** The answers of one target, or the member that is wrong. At most one entry has no `input`. */
function answersOf(target: string, entries: unknown): string | undefined {
  if (!Array.isArray(entries)) {
    return pointer("test", "answers", target);
  }
  let fixed = false;
  for (const [index, entry] of entries.entries()) {
    const at = (...rest: string[]) => pointer("test", "answers", target, index, ...rest);
    if (!isObject(entry)) {
      return at();
    }
    const other = Object.keys(entry).find(key => key !== "input" && key !== "output");
    if (other !== undefined) {
      return at(other);
    }
    if (!isObject(entry.output)) {
      return at("output");
    }
    if (entry.input === undefined) {
      if (fixed) {
        return at();
      }
      fixed = true;
    } else if (!isObject(entry.input)) {
      return at("input");
    }
  }
  return undefined;
}

/**
 * The `test` member of `POST /runs`, validated as untrusted input before any run is admitted: `{ live?, answers? }`
 * with no other key, each target a name, each input and output a JSON object, and within the ceilings above.
 */
export function testPlan(value: unknown): Parsed {
  if (!isObject(value)) {
    return { member: "/test" };
  }
  const other = Object.keys(value).find(key => key !== "live" && key !== "answers");
  if (other !== undefined) {
    return { member: pointer("test", other) };
  }
  const { live = [], answers = {} } = value;
  const member = liveMember(live) ?? answersMember(answers);
  if (member !== undefined) {
    return { member };
  }
  return { plan: { live: live as string[], answers: answers as unknown as Record<string, Answer[]> } };
}

function liveMember(live: unknown): string | undefined {
  if (!Array.isArray(live) || live.length > testPlanLimits.maxLive) {
    return "/test/live";
  }
  const grant = live.findIndex(entry => !isGrant(entry));
  return grant === -1 ? undefined : pointer("test", "live", grant);
}

function answersMember(answers: unknown): string | undefined {
  if (!isObject(answers)) {
    return "/test/answers";
  }
  let count = 0;
  for (const [target, entries] of Object.entries(answers)) {
    if (!isName(target)) {
      return pointer("test", "answers", target);
    }
    const wrong = answersOf(target, entries);
    if (wrong !== undefined) {
      return wrong;
    }
    count += (entries as unknown[]).length;
    if (count > testPlanLimits.maxAnswers) {
      return "/test/answers";
    }
  }
  return undefined;
}
