const words: ReadonlyMap<string, string> = new Map([
  ["source", "code"],
  ["inputSchemaText", "input schema"],
  ["outputSchemaText", "output schema"],
  ["limitsText", "limits"],
  ["inputText", "input"],
  ["expectedOutputText", "expected output"],
]);

/** A field of a task or a case as the console calls it. */
export const fieldWord = (field: string) => words.get(field) ?? field;
