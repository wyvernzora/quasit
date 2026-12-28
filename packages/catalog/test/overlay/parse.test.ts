import { describe, expect, it } from "vitest";

import { overlayDigest, overlayLimits, overlayPath, overlayPaths, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { code, formats, metadata } from "../support/workspace.js";

const parse = (value: unknown, limits = {}) => parseOverlay(value, formats, limits);

function refusal(value: unknown, limits = {}) {
  try {
    parse(value, limits);
  } catch (error) {
    expect(error).toMatchObject({ code: codes.invalid });
    return (error as Error).message;
  }
  throw new Error("Expected a refusal");
}

describe("parseOverlay", () => {
  it("keeps each path's text or deletion, for any task file of a known format", () => {
    const value = {
      "tasks/triage/classify/task.yaml": metadata,
      "tasks/triage/classify/task.txt": code,
      "tasks/triage/review/task.note": "  hi \n",
      "tasks/a.b/c_d/-e/task.yaml": null,
    };
    expect(Object.fromEntries(parse(value))).toEqual(value);
  });

  it("takes an empty object, and one without a prototype, as an overlay that changes nothing", () => {
    expect(parse({}).size).toBe(0);
    expect(parse(Object.create(null)).size).toBe(0);
  });

  const segments = "Expected a relative path with no empty, . or .. segment";
  const roots = "Expected a path under tasks/";
  const files = "Expected task.yaml, task.txt, task.note in a directory under ";
  const cases =
    "A path in a cases/ directory must be tasks/<task directory>/cases/<name>.json, with a name of lowercase " +
    "letters, digits, - and _ that starts with a letter or a digit";
  it.each([
    ["a leading slash", "/tasks/x/task.yaml", segments],
    ["a dot segment", "tasks/./x/task.yaml", segments],
    ["a dot-dot segment", "tasks/x/../y/task.yaml", segments],
    ["an empty segment", "tasks//x/task.yaml", segments],
    ["a trailing slash", "tasks/x/task.yaml/", segments],
    ["the empty path", "", segments],
    ["a backslash", "tasks/x\\y/task.yaml", "A path may not hold a NUL or a backslash"],
    ["a NUL", "tasks/x\0/task.yaml", "A path may not hold a NUL or a backslash"],
    ["mounts.yaml", "mounts.yaml", roots],
    ["quasit.yaml", "quasit.yaml", roots],
    ["connections.yaml", "connections.yaml", roots],
    ["a file under another directory", "vendor/bundle/get/task.yaml", roots],
    ["a file under workflows/", "workflows/x/task.yaml", roots],
    ["a root named in another case", "Tasks/x/task.yaml", roots],
    ["a task file directly in a root", "tasks/task.yaml", files + "tasks/"],
    ["tasks/ alone", "tasks", files + "tasks/"],
    ["a file that is not a task file", "tasks/x/README.md", files + "tasks/"],
    ["a task file inside a cases/ directory", "tasks/x/cases/task.yaml", cases],
    ["a task file below a cases/ directory", "tasks/x/cases/y/task.txt", cases],
    ["an invalid directory name", "tasks/bad name/task.yaml", 'Invalid directory name "bad name"'],
    ["a directory starting with a dot", "tasks/.x/task.yaml", 'Invalid directory name ".x"'],
  ])("refuses %s, naming the path", (_, path, problem) => {
    const named = "Overlay " + JSON.stringify(path) + ": " + problem;
    expect(refusal({ "tasks/ok/task.yaml": metadata, [path]: metadata })).toBe(named);
    expect(refusal({ [path]: null })).toBe(named);
  });

  it.each([
    ["empty text", "", "Expected nonempty text in task.yaml"],
    ["whitespace", " \n\t", "Expected nonempty text in task.yaml"],
    ["a NUL", "description: x\0\n", "Expected nonempty text in task.yaml"],
    ["a lone surrogate", "description: \ud800\n", "Expected well-formed Unicode text"],
    ["a number", 5, "Expected text or null"],
    ["a boolean", false, "Expected text or null"],
    ["an array", ["x"], "Expected text or null"],
    ["an object", { text: "x" }, "Expected text or null"],
  ])("refuses %s as a file's text, naming the path", (_, text, problem) => {
    expect(refusal({ "tasks/x/task.yaml": metadata, "tasks/y/task.yaml": text })).toBe(
      'Overlay "tasks/y/task.yaml": ' + problem,
    );
  });

  it.each([
    ["an array", []],
    ["null", null],
    ["text", "tasks/x/task.yaml"],
    ["a number", 1],
    ["a map", new Map([["tasks/x/task.yaml", metadata]])],
    ["undefined", undefined],
  ])("refuses %s as the overlay", (_, value) => {
    expect(refusal(value)).toBe("Overlay: Expected an object mapping each path to text or null");
  });

  const many = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`tasks/t${String(index)}/task.yaml`, null]));

  it("takes as many paths as the limit allows and refuses one more", () => {
    expect(parse(many(3), { maxEntries: 3 }).size).toBe(3);
    expect(refusal(many(4), { maxEntries: 3 })).toBe("Overlay: Expected at most 3 paths");
    expect(parse(many(overlayLimits.maxEntries)).size).toBe(overlayLimits.maxEntries);
    expect(refusal(many(overlayLimits.maxEntries + 1))).toBe(
      `Overlay: Expected at most ${String(overlayLimits.maxEntries)} paths`,
    );
  });

  it("takes a path with as many directories below its root as the limit allows and refuses one more", () => {
    expect(overlayPaths.maxDirectories).toBe(32);
    const deep = (count: number) => "tasks/" + "d/".repeat(count) + "task.yaml";
    expect(parse({ [deep(32)]: metadata }).size).toBe(1);
    expect(refusal({ [deep(33)]: null })).toBe(
      "Overlay " + JSON.stringify(deep(33)) + ": A path may hold at most 32 directories below tasks/",
    );
  });

  it("takes a path of as many UTF-8 bytes as the limit allows and refuses one more", () => {
    expect(overlayPaths.maxBytes).toBe(1024);
    const long = (bytes: number) => "tasks/" + "x".repeat(bytes - 16) + "/task.yaml";
    expect(long(1024)).toHaveLength(1024);
    expect(parse({ [long(1024)]: metadata }).size).toBe(1);
    expect(refusal({ [long(1025)]: null })).toBe(
      "Overlay " + JSON.stringify(long(1025)) + ": A path may hold at most 1024 bytes",
    );
    // Each "é" is two bytes, so this path is refused for its length before its name is checked.
    const wide = "tasks/" + "é".repeat(505) + "/task.yaml";
    expect(wide.length).toBeLessThan(1024);
    expect(refusal({ [wide]: null })).toBe("Overlay " + JSON.stringify(wide) + ": A path may hold at most 1024 bytes");
  });

  it("refuses a path that is a directory of another, naming both, in either order", () => {
    const file = "tasks/x/task.yaml";
    const below = "tasks/x/task.yaml/y/task.txt";
    const problem = `Overlay "${file}": A directory of "${below}" cannot also be a file`;
    expect(refusal({ [file]: metadata, [below]: code })).toBe(problem);
    expect(refusal({ [below]: null, [file]: null })).toBe(problem);
    expect(parse({ "tasks/x/task.yaml": metadata, "tasks/x/task.yamlx/task.txt": code }).size).toBe(2);
    // With two such pairs, the refusal names the first in path order, whatever the order of the keys.
    const pairs = { [below]: null, [file]: null, "tasks/w/task.yaml/z/task.txt": code, "tasks/w/task.yaml": null };
    const first = 'Overlay "tasks/w/task.yaml": A directory of "tasks/w/task.yaml/z/task.txt" cannot also be a file';
    expect(refusal(pairs)).toBe(first);
    expect(refusal(Object.fromEntries(Object.entries(pairs).reverse()))).toBe(first);
  });

  it("takes texts up to the byte limit in UTF-8 and refuses one byte more, naming the path that crossed it", () => {
    // "é" is two bytes in UTF-8, so a limit counted in characters would let the second overlay through.
    const texts = { "tasks/a/task.yaml": "é".repeat(3), "tasks/b/task.yaml": "abcd", "tasks/c/task.yaml": null };
    expect(parse(texts, { maxBytes: 10 }).size).toBe(3);
    expect(refusal(texts, { maxBytes: 9 })).toBe('Overlay "tasks/b/task.yaml": The texts exceed 9 bytes together');
    const big = { "tasks/a/task.yaml": "x".repeat(overlayLimits.maxBytes) };
    expect(parse(big).size).toBe(1);
    expect(refusal({ ...big, "tasks/b/task.yaml": "y" })).toBe(
      `Overlay "tasks/b/task.yaml": The texts exceed ${String(overlayLimits.maxBytes)} bytes together`,
    );
  });
});

describe("overlayDigest", () => {
  const base = { "tasks/x/task.yaml": metadata, "tasks/x/task.txt": code, "tasks/y/task.yaml": null };
  const digest = (value: object) => overlayDigest(parse(value));

  it("ignores the order of the entries", () => {
    const reversed = Object.fromEntries(Object.entries(base).reverse());
    expect(Object.keys(reversed)).not.toEqual(Object.keys(base));
    expect(digest(reversed)).toBe(digest(base));
    expect(digest(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ["a text", { ...base, "tasks/x/task.txt": code + " " }],
    ["a path", { "tasks/x/task.yaml": metadata, "tasks/x/task.txt": code, "tasks/yy/task.yaml": null }],
    ["a text into a deletion", { ...base, "tasks/x/task.txt": null }],
    ["a deletion into a text", { ...base, "tasks/y/task.yaml": "null" }],
    ["a missing entry", { "tasks/x/task.yaml": metadata, "tasks/x/task.txt": code }],
  ])("changes with %s", (_, other) => {
    expect(digest(other)).not.toBe(digest(base));
  });
});

describe("overlayPath", () => {
  it("accepts exactly the paths parseOverlay accepts, by the same rules and limits", () => {
    const deep = "tasks/" + "d/".repeat(overlayPaths.maxDirectories) + "task.yaml";
    const deeper = "tasks/" + "d/".repeat(overlayPaths.maxDirectories + 1) + "task.yaml";
    const long = "tasks/" + "x".repeat(overlayPaths.maxBytes) + "/task.yaml";
    const paths = ["tasks/a/task.yaml", "tasks/a/b/task.txt", deep, deeper, long, "tasks/cases/task.yaml"];
    const more = [
      "tasks/a/cases/task.yaml",
      "tasks/a/README.md",
      "quasit.yaml",
      "workflows/a/task.yaml",
      "tasks/task.yaml",
      "tasks/A b/task.yaml",
      "tasks/a/cases/one.json",
      "tasks/a/cases/One.json",
      "tasks/cases/one.json",
      "tasks/a/cases/b/one.json",
    ];
    for (const path of [...paths, ...more]) {
      let parsed = true;
      try {
        parse({ [path]: null });
      } catch {
        parsed = false;
      }
      expect([path, overlayPath(path, formats)]).toEqual([path, parsed]);
    }
    expect([deep, deeper, long].map(path => overlayPath(path, formats))).toEqual([true, false, false]);
  });
});
