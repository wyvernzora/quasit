import { describe, expect, it } from "vitest";

import { overlayLimits, overlayPath, overlayPaths, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { at, task } from "../support/both.js";
import { loaded, overlaid } from "../support/overlaid.js";
import { code, formats, metadata } from "../support/workspace.js";

const parse = (value: unknown, limits = {}) => parseOverlay(value, formats, limits);
const one = '{\n  "input": { "id": "T-1" },\n  "expect": { "routed": true }\n}\n';

function refusal(value: unknown, limits = {}) {
  try {
    parse(value, limits);
  } catch (error) {
    expect(error).toMatchObject({ code: codes.invalid });
    return (error as Error).message;
  }
  throw new Error("Expected a refusal");
}

describe("a case file in an overlay", () => {
  it.each(["tasks/x/cases/one.json", "tasks/a/b/cases/t-1_x.json", "tasks/x/cases/9.json", "tasks/x/cases/a-.json"])(
    "is addressable at %s, as a text or a deletion",
    path => {
      expect(Object.fromEntries(parse({ [path]: one, "tasks/x/task.yaml": metadata }))).toEqual({
        [path]: one,
        "tasks/x/task.yaml": metadata,
      });
      expect(Object.fromEntries(parse({ [path]: null }))).toEqual({ [path]: null });
      expect(overlayPath(path, formats)).toBe(true);
    },
  );

  const rule =
    "A path in a cases/ directory must be tasks/<task directory>/cases/<name>.json, with a name of lowercase " +
    "letters, digits, - and _ that starts with a letter or a digit";
  it.each([
    ["another ending", "tasks/x/cases/x.txt"],
    ["no ending", "tasks/x/cases/one"],
    ["a subdirectory", "tasks/x/cases/sub/x.json"],
    ["an upper-case name", "tasks/x/cases/X.json"],
    ["a name starting with -", "tasks/x/cases/-a.json"],
    ["a name starting with _", "tasks/x/cases/_a.json"],
    ["a name with a dot", "tasks/x/cases/a.b.json"],
    ["an empty name", "tasks/x/cases/.json"],
    ["a cases/ directly under tasks/", "tasks/cases/x.json"],
    ["a cases/ inside a cases/", "tasks/x/cases/cases/x.json"],
    ["a cases/ below a cases/", "tasks/x/cases/y/cases/x.json"],
  ])("is refused with %s, as a text and as a deletion, saying what is allowed", (_, path) => {
    const named = "Overlay " + JSON.stringify(path) + ": " + rule;
    expect(refusal({ [path]: one })).toBe(named);
    expect(refusal({ [path]: null })).toBe(named);
    expect(overlayPath(path, formats)).toBe(false);
  });

  it("is refused with an invalid directory name on the way to it", () => {
    expect(refusal({ "tasks/bad name/cases/one.json": one })).toBe(
      'Overlay "tasks/bad name/cases/one.json": Invalid directory name "bad name"',
    );
  });

  it.each([
    ["not JSON", "{", "Expected JSON"],
    ["a list", "[]", "Expected a JSON object"],
    ["an unknown member", '{"inputs":{}}', 'Unknown member "inputs"'],
    ["an input that is no object", '{"input":[]}', "Expected input to be an object"],
    ["a live target that is no text", '{"live":[1]}', "Expected live to be a list of targets"],
    [
      "answers that are no map",
      '{"answers":[]}',
      "Expected answers to map each target to a list of { input?, output } objects",
    ],
    [
      "an answer without output",
      '{"answers":{"a/b":[{"input":{}}]}}',
      "Expected answers to map each target to a list of { input?, output } objects",
    ],
    ["an expect that is no object", '{"expect":"routed"}', "Expected expect to be an object"],
    ["a number too large to be finite", '{"expect":{"n":1e400}}', "Expected every number to be finite"],
    [
      "an input nested 6,000 levels deep",
      '{"input":' + '{"a":'.repeat(6000) + "1" + "}".repeat(6001),
      "Expected at most 128 nested levels",
    ],
  ])("is refused when its text holds %s, by the rule the client reads a case with", (_, text, fault) => {
    expect(refusal({ "tasks/x/task.yaml": metadata, "tasks/x/cases/one.json": text })).toBe(
      'Overlay "tasks/x/cases/one.json": Not a case: ' + fault,
    );
  });

  it("is refused with a text any task file is refused with", () => {
    expect(refusal({ "tasks/x/cases/one.json": " \n" })).toBe(
      'Overlay "tasks/x/cases/one.json": Expected nonempty text in one.json',
    );
    expect(refusal({ "tasks/x/cases/one.json": '{"input":{"a":"\ud800"}}' })).toBe(
      'Overlay "tasks/x/cases/one.json": Expected well-formed Unicode text',
    );
  });

  it("counts toward the overlay's byte limit before its JSON is read", () => {
    const big = "x".repeat(overlayLimits.maxBytes);
    expect(refusal({ "tasks/x/task.yaml": big, "tasks/x/cases/one.json": "[" })).toBe(
      `Overlay "tasks/x/cases/one.json": The texts exceed ${String(overlayLimits.maxBytes)} bytes together`,
    );
  });

  it("is addressable for a task as deep as the limit allows, whose cases/ is not walked", () => {
    const deep = (count: number) => "tasks/" + "d/".repeat(count) + "cases/one.json";
    expect(parse({ [deep(overlayPaths.maxDirectories)]: one }).size).toBe(1);
    expect(refusal({ [deep(overlayPaths.maxDirectories + 1)]: null })).toBe(
      "Overlay " + JSON.stringify(deep(33)) + ": A path may hold at most 32 directories below tasks/",
    );
  });
});

describe("a load under an overlay that holds cases, from a working tree and from a commit alike", () => {
  const files = { ...at("x", task), ...at("ns/y", task), "x/cases/old.json": "{}\n", "x/cases/bad.json": "[" };

  it("loads exactly as it would without the cases", async () => {
    const changed = { "tasks/x/task.txt": "export default () => ({})" };
    const cases = {
      "tasks/x/cases/new.json": one,
      "tasks/x/cases/old.json": one,
      "tasks/x/cases/bad.json": null,
      "tasks/ns/y/cases/one.json": one,
      "tasks/x/cases/missing.json": null,
    };
    const without = await overlaid(files, {}, changed);
    const withCases = await overlaid(files, {}, { ...changed, ...cases });
    expect(without.disk.error).toBeUndefined();
    expect(withCases.disk).toEqual(without.disk);
    expect(withCases.commit).toEqual({ tasks: { ...loaded(without.commit), commit: withCases.head } });
    expect([...loaded(withCases.disk).tasks.keys()].sort()).toEqual(["ns/y", "x"]);
  });

  it("takes the deleted cases of a task the overlay deletes as going with it", async () => {
    const gone = { "tasks/x/task.yaml": null, "tasks/x/task.txt": null };
    const cases = { "tasks/x/cases/old.json": null, "tasks/x/cases/bad.json": null };
    const result = await overlaid(files, {}, { ...gone, ...cases });
    expect(result.disk).toEqual((await overlaid(files, {}, gone)).disk);
    expect([...loaded(result.disk).tasks.keys()]).toEqual(["ns/y"]);
    expect(result.commit.error).toBeUndefined();
  });

  const stray = (directory: string) =>
    `QuasitError: ${directory}/cases/one.json: A case must lie beside a task's files, and ${directory}/ holds no task under the overlay`;
  const unheld = (directory: string) => stray(directory).replace("under the overlay", "without the overlay");
  it.each([
    ["a directory that does not exist", {}, "tasks/nope"],
    // Its cases/ holds a task, so the walk would take the case for a stray file of a namespace and ignore it.
    ["a namespace", {}, "tasks/ns"],
    ["a task the overlay deletes", { "tasks/x/task.yaml": null, "tasks/x/task.txt": null }, "tasks/x"],
  ])("refuses a case written beside %s", async (_, changes, directory) => {
    const base = { ...files, ...at("ns/cases/t", task) };
    const { disk, commit } = await overlaid(base, {}, { ...changes, [directory + "/cases/one.json"]: one });
    expect(disk).toEqual({ error: stray(directory) });
    expect(commit).toEqual(disk);
  });

  it.each([
    ["a directory that does not exist", "tasks/nope"],
    ["a namespace", "tasks/ns"],
  ])("refuses a case deleted beside %s, as no task of the base", async (_, directory) => {
    const base = { ...files, ...at("ns/cases/t", task) };
    const { disk, commit } = await overlaid(base, {}, { [directory + "/cases/one.json"]: null });
    expect(disk).toEqual({ error: unheld(directory) });
    expect(commit).toEqual(disk);
  });

  it("refuses to delete a file of a task in a directory named cases, which is no case", async () => {
    const base = { ...files, ...at("ns/cases", task), "ns/cases/data.json": one };
    const { disk, commit } = await overlaid(base, {}, { "tasks/ns/cases/data.json": null });
    expect(disk).toEqual({ error: unheld("tasks/ns").replace("cases/one.json", "cases/data.json") });
    expect(commit).toEqual(disk);
  });

  it("refuses to delete a file of a task in a directory named cases beside a task the overlay writes", async () => {
    const base = { ...files, ...at("ns/cases", task), "ns/cases/data.json": one };
    const changes = { "tasks/ns/task.yaml": metadata, "tasks/ns/task.txt": code, "tasks/ns/cases/data.json": null };
    const { disk, commit } = await overlaid(base, {}, changes);
    expect(disk).toEqual({ error: unheld("tasks/ns").replace("cases/one.json", "cases/data.json") });
    expect(commit).toEqual(disk);
  });

  it("refuses a case deleted beside a namespace that holds a file, which is no task file", async () => {
    const base = { ...files, "ns/README.md": "Tasks of ns" };
    const { disk, commit } = await overlaid(base, {}, { "tasks/ns/cases/one.json": null });
    expect(disk).toEqual({ error: unheld("tasks/ns") });
    expect(commit).toEqual(disk);
  });

  it("takes a renamed task's cases as deleted with its old directory and written beside its new one", async () => {
    const renamed = {
      "tasks/x/task.yaml": null,
      "tasks/x/task.txt": null,
      "tasks/x/cases/old.json": null,
      "tasks/x/cases/bad.json": null,
      "tasks/z/task.yaml": metadata,
      "tasks/z/task.txt": code,
      "tasks/z/cases/old.json": one,
    };
    const { disk, commit } = await overlaid(files, {}, renamed);
    expect(disk.error).toBeUndefined();
    expect(commit.error).toBeUndefined();
    expect([...loaded(disk).tasks.keys()].sort()).toEqual(["ns/y", "z"]);
  });
});
