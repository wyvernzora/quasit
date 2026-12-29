import { parseCase } from "@quasit/catalog/case";

import type { SavedCase } from "../../src/cases/list.js";

/** The case `file` of the task `t`, named "Case <file>", which holds `text`. */
export const savedCase = (file: string, text = "{}"): SavedCase => ({
  ...{ task: "t", path: "tasks/t/cases/" + file + ".json", file: file + ".json", name: "Case " + file, text },
  parsed: parseCase(text),
});
