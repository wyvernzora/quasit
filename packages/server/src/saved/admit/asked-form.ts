import { compileWire, wireSchema } from "../../request/wire.js";

import type { AskedTest } from "./asked.js";

const object = (properties: object) => ({ type: "object", properties });
const unrepeated = (...keys: readonly string[]) => ({ type: "array", distinct: keys });

const may = object({
  live: unrepeated("kind", "id", "tool"),
  modelGrants: unrepeated("taskId", "version", "provider", "model"),
});
/** At most one of them fits any call, and at most one is recorded for the very same input. */
const answers = unrepeated("target/kind", "target/id", "target/tool", "kind", "input");

/** What the document cannot say of a test: that no list names one thing twice. */
export const namesNothingTwice = object({ may, given: object({ answers }) });

/** Whether a start can ask for this test. Any other member is left to whoever adds one. */
export const isAskedTest = compileWire<AskedTest>({ allOf: [wireSchema("AskedTest"), namesNothingTwice] });
