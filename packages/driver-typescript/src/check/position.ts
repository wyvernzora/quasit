import type ts from "typescript";

/** Where `offset` lies in `file`, from 1 and in characters. An editor shows no column for a byte order mark. */
export function sourcePosition(file: ts.SourceFile, offset: number) {
  const { line, character } = file.getLineAndCharacterOfPosition(offset);
  return { line: line + 1, column: character + 1 - (line === 0 && file.text.startsWith("﻿") ? 1 : 0) };
}
