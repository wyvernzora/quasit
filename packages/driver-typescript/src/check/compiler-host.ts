import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import ts from "typescript";

const libraryDirectory = dirname(ts.getDefaultLibFilePath({}));
// The libraries the transpile target needs, and nothing a task could reach for, such as the DOM or a host's types.
const targetLibrary = /^lib\.(es5|es20\d\d(\.[a-z]+)*|decorators(\.legacy)?)\.d\.ts$/;
// The libraries are the same for every check, so the worker parses each once.
const parsedLibraries = new Map<string, ts.SourceFile>();

function readLibrary(path: string) {
  if (dirname(path) !== libraryDirectory || !targetLibrary.test(basename(path))) {
    return undefined;
  }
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
  const read = (path: string) => files.get(path) ?? readLibrary(path);
  return {
    getSourceFile(path, target) {
      const cached = parsedLibraries.get(path);
      if (cached) {
        return cached;
      }
      const text = read(path);
      if (text === undefined) {
        return undefined;
      }
      const file = ts.createSourceFile(path, text, target, true);
      if (!files.has(path)) {
        parsedLibraries.set(path, file);
      }
      return file;
    },
    getDefaultLibFileName: () => join(libraryDirectory, ts.getDefaultLibFileName(options)),
    getDefaultLibLocation: () => libraryDirectory,
    writeFile: () => undefined,
    getCurrentDirectory: () => "/",
    getCanonicalFileName: path => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: path => read(path) !== undefined,
    readFile: read,
    directoryExists: path => directories.has(path) || path === libraryDirectory,
    getDirectories: () => [],
    realpath: path => path,
  };
}
