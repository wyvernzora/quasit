import { describe, expect, it } from "vitest";

import { codes, type Json } from "@quasit/core";

import { allowanceFor, readModelGrants } from "../../../src/durable/admission/model-grants.js";
import type { ModelGrant, ModelRequest } from "../../../src/durable/frames/kinds.js";
import { thrownBy } from "../../support/durable/refused.js";

const run = { maxModelRequests: 10, maxTokens: 1000 };
const request: ModelRequest = { task: "jobs/sum", revision: "a1", provider: "acme", model: "large" };
const grant: ModelGrant = { ...request, maxRequests: 2, maxTokens: 100 };
const names = ["task", "revision", "provider", "model"] as const;

/** Reads values that the reader's type does not take, as a caller that lost the type could give them. */
const read = (value: unknown, limits: Parameters<typeof readModelGrants>[1]) => readModelGrants(value as Json, limits);
const ceilings = ["maxRequests", "maxTokens"] as const;

/** The refusal of a list whose second entry is this one. */
const refusalOf = (entry: unknown) => thrownBy(() => read([{ ...grant, task: "jobs/first" }, entry], run));
const refusal = (message: string) => ({ name: "QuasitError", code: codes.invalid, message });
const without = (member: string) => Object.fromEntries(Object.entries(grant).filter(([key]) => key !== member));

/** Each request that differs from `request` in one name alone. */
const nearMisses: [string, ModelRequest][] = [
  ...names.map((name): [string, ModelRequest] => [`another ${name}`, { ...request, [name]: "other" }]),
  ...names.map((name): [string, ModelRequest] => [
    `a ${name} of another case`,
    { ...request, [name]: request[name].toUpperCase() },
  ]),
  ...names.map((name): [string, ModelRequest] => [
    `a ${name} with a space after it`,
    { ...request, [name]: request[name] + " " },
  ]),
];
const wildcards = names.map((name): [string, ModelRequest] => [`* as its ${name}`, { ...request, [name]: "*" }]);

describe("reading the model grants of a start", () => {
  it("finds none in an absent or an empty list", () => {
    // Not through `read`, whose cast would hide a reader that no longer takes an absent list.
    expect(readModelGrants(undefined, run)).toEqual([]);
    expect(read([], run)).toEqual([]);
  });

  it("answers copies, which the caller cannot change", () => {
    const given = { ...grant };
    const grants = read([given], run);
    given.maxRequests = 9;
    expect(grants).toEqual([grant]);
  });

  it("refuses a value that has no JSON text", () => {
    expect(refusalOf({ ...grant, maxRequests: 7n })).toMatchObject(refusal("modelGrants must be plain data"));
    expect(thrownBy(() => read(() => [grant], run))).toMatchObject(refusal("modelGrants must be plain data"));
  });

  it.each(["*", "jobs/*", "large*"])("refuses %s as any of the names, since a grant is for one of each", pattern => {
    for (const name of names) {
      const refused = refusalOf({ ...grant, [name]: pattern }) as Error;
      expect(refused).toMatchObject({ name: "QuasitError", code: codes.invalid });
      expect(refused.message).toMatch(new RegExp(`^modelGrants/1/${name} must match pattern`));
    }
  });

  it("takes 1,024 grants with names of 1,024 characters, and no more of either", () => {
    // Two code units each, since the limit counts characters.
    const long = "\u{1F600}".repeat(1024);
    const many = Array.from({ length: 1024 }, (_, index) => ({ ...grant, task: `${long.slice(8)}${String(index)}` }));
    const full = [...many.slice(1), { ...grant, model: long }];
    expect(read(full, run)).toHaveLength(1024);
    expect(thrownBy(() => read([...many, grant], run))).toMatchObject(
      refusal("modelGrants must NOT have more than 1024 items"),
    );
    for (const name of names) {
      const tooLong = refusal(`modelGrants/1/${name} must NOT have more than 1024 characters`);
      expect(refusalOf({ ...grant, [name]: long + "a" })).toMatchObject(tooLong);
    }
  });

  it.each([[null], [{}], ["secret"], [{ 0: grant, length: 1 }]])("refuses %j, which is no list", value => {
    expect(thrownBy(() => read(value, run))).toMatchObject(refusal("modelGrants must be array"));
  });

  it.each([[null], ["secret"], [[grant]], [undefined]])("refuses the entry %j", entry => {
    expect(refusalOf(entry)).toMatchObject(refusal("modelGrants/1 must be object"));
  });

  it.each([...names, ...ceilings])("refuses an entry without %s", member => {
    const missing = refusal(`modelGrants/1 must have required property '${member}'`);
    expect(refusalOf(without(member))).toMatchObject(missing);
    expect(refusalOf({ ...grant, [member]: undefined })).toMatchObject(missing);
  });

  it("refuses an entry with another member, whose name it does not repeat", () => {
    const extra = refusal("modelGrants/1 must NOT have additional properties");
    expect(refusalOf({ ...grant, secret: true })).toMatchObject(extra);
  });

  it.each([
    ...[null, 7, true, ["secret"], { secret: 1 }].map(value => [value, "must be string"] as const),
    ["", "must NOT have fewer than 1 characters"] as const,
  ])("refuses %j as any of the names", (value, rule) => {
    for (const name of names) {
      expect(refusalOf({ ...grant, [name]: value })).toMatchObject(refusal(`modelGrants/1/${name} ${rule}`));
    }
  });

  it.each(["a\0", "a\ud800"])("refuses %j as any of the names, which no store can keep", value => {
    for (const name of names) {
      expect(refusalOf({ ...grant, [name]: value })).toMatchObject(refusal("ID or task name is not valid text"));
    }
  });

  const unlimited = { maxModelRequests: Infinity, maxTokens: Infinity };
  const most = Number.MAX_SAFE_INTEGER;

  it.each([
    ...[null, "7", true, [7], 1.5, NaN, Infinity, -Infinity].map(value => [value, "must be integer"] as const),
    ...[0, -0, -7].map(value => [value, "must be >= 1"] as const),
    [most + 1, `must be <= ${String(most)}`] as const,
  ])("refuses %s as either ceiling, whatever the run's own", (value, rule) => {
    for (const member of ceilings) {
      const thrown = thrownBy(() => read([{ ...grant, [member]: value }], unlimited));
      expect(thrown).toMatchObject(refusal(`modelGrants/0/${member} ${rule}`));
    }
  });

  it("takes the largest safe integer as either ceiling", () => {
    const largest = { ...grant, maxRequests: most, maxTokens: most };
    expect(read([largest], unlimited)).toEqual([largest]);
  });

  it("refuses a ceiling over the run's own, not one that equals it", () => {
    const full = { ...grant, maxRequests: 10, maxTokens: 1000 };
    expect(refusalOf(full)).toBeUndefined();
    const overRequests = refusal("modelGrants/1/maxRequests must not be over the run's maxModelRequests");
    expect(refusalOf({ ...full, maxRequests: 11 })).toMatchObject(overRequests);
    const overTokens = refusal("modelGrants/1/maxTokens must not be over the run's maxTokens");
    expect(refusalOf({ ...full, maxTokens: 1001 })).toMatchObject(overTokens);
  });

  it("refuses two entries of the same four names, whatever their ceilings", () => {
    const repeated = refusal("modelGrants/2 must not have the task, revision, provider and model of modelGrants/0");
    const other = { ...grant, task: "jobs/other" };
    expect(thrownBy(() => read([grant, other, grant], run))).toMatchObject(repeated);
    const raised = { ...grant, maxRequests: 3, maxTokens: 300 };
    expect(thrownBy(() => read([grant, other, raised], run))).toMatchObject(repeated);
  });

  it.each(nearMisses)("keeps two entries when one has %s", (_, near) => {
    const pair = [grant, { ...grant, ...near }];
    expect(read(pair, run)).toEqual(pair);
  });
});

describe("the model grant of a request", () => {
  const noGrant = { name: "QuasitError", code: codes.unavailable, message: "No model grant for this request" };

  it("is the one of its four names, which a run's requests share", () => {
    const more = { ...grant, maxRequests: 9 };
    expect(allowanceFor([{ ...more, revision: "b2" }, grant, { ...more, model: "small" }], request)).toEqual({
      grant: request,
      limits: { maxRequests: 2, maxTokens: 100, tokenCeiling: "soft" },
    });
  });

  it.each([...nearMisses, ...wildcards])("is not found for %s", (_, near) => {
    expect(thrownBy(() => allowanceFor([grant], near))).toMatchObject(noGrant);
  });

  it.each(["/", ",", " ", '"'])("is not found when a %j moves from one name to the next", mark => {
    const before = { ...request, provider: "acme" + mark + "large", model: "x" };
    const after = { ...grant, provider: "acme", model: "large" + mark + "x" };
    expect(thrownBy(() => allowanceFor([after], before))).toMatchObject(noGrant);
  });

  it("is not found when names differ as an accented letter and its two parts", () => {
    for (const name of names) {
      const composed = { ...grant, [name]: "\u00e9" };
      expect(thrownBy(() => allowanceFor([composed], { ...request, [name]: "e\u0301" }))).toMatchObject(noGrant);
    }
  });
});
