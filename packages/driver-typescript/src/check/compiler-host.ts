import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import ts from "typescript";

const libraries = dirname(ts.getDefaultLibFilePath({}));
// The libraries the transpile target needs, and nothing a task could reach for, such as the DOM or a host's types.
const allowed = /^lib\.(es5|es20\d\d(\.[a-z]+)*|decorators(\.legacy)?)\.d\.ts$/;
const parsed = new Map<string, ts.SourceFile>();

function library(path: string) {
  if (dirname(path) !== libraries || !allowed.test(basename(path))) return undefined;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * A host that serves `files` and TypeScript's own libraries for the target, and nothing else: no other file is read,
 * whatever a task imports or references, and nothing is written.
 */
export function compilerHost(files: ReadonlyMap<string, string>, options: ts.CompilerOptions): ts.CompilerHost {
  const directories = new Set([...files.keys()].flatMap(path => [dirname(path), dirname(dirname(path))]));
  const read = (path: string) => files.get(path) ?? library(path);
  return {
    getSourceFile(path, target) {
      const known = parsed.get(path);
      if (known) return known;
      const text = read(path);
      if (text === undefined) return undefined;
      const file = ts.createSourceFile(path, text, target, true);
      // The libraries are the same for every check, so the worker parses each once.
      if (!files.has(path)) parsed.set(path, file);
      return file;
    },
    getDefaultLibFileName: () => join(libraries, ts.getDefaultLibFileName(options)),
    getDefaultLibLocation: () => libraries,
    writeFile: () => undefined,
    getCurrentDirectory: () => "/",
    getCanonicalFileName: path => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: path => read(path) !== undefined,
    readFile: read,
    directoryExists: path => directories.has(path) || path === libraries,
    getDirectories: () => [],
    realpath: path => path,
  };
}
