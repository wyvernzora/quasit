/**
 * The element ID of a form field by its key, such as `name` or `input/mode`. Every character but a letter, a digit
 * and `-` is written as its code between underscores, so two keys never share an ID: `input/a.b` and `input/a_b`
 * differ.
 */
export const fieldId = (key: string) =>
  "wf-" + key.replaceAll(/[^A-Za-z0-9-]/g, character => "_" + character.charCodeAt(0).toString(16) + "_");

/** The element ID of the error under a form field by its key, which no field's ID can be: those all start `wf-`. */
export const errorId = (key: string) => "error-" + fieldId(key);
