import type ts from "typescript";

/** Where `at` lies in `file`, from 1 and in characters. An editor shows no column for a byte order mark. */
export function sourcePosition(file: ts.SourceFile, at: number) {
  const { line, character } = file.getLineAndCharacterOfPosition(at);
  return { line: line + 1, column: character + 1 - (line === 0 && file.text.startsWith("﻿") ? 1 : 0) };
}
