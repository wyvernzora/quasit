import { closed, flag, json, listOf, sha256, text } from "./parts.js";

const name = { ...text, minLength: 1 };

const tool = closed(
  {
    contract: closed({ name, description: text, input: json, output: json }),
    driver: text,
    schemaTier: { enum: ["strict", "foreign"] },
  },
  { readOnly: flag },
);
export const toolList = listOf(tool, "contract/name");

const grant = closed({ callerRevision: sha256, alias: text, target: name, allowed: { type: "boolean" } });
/** One decision for each binding, whatever it leads to. */
export const grantList = listOf(grant, "callerRevision", "alias");

const pin = closed({ name, identity: { anyOf: [sha256, { type: "null" }] } });

export const terms = closed({
  state: { enum: ["server", "private"] },
  hosts: toolList,
  grants: grantList,
  sources: listOf(pin, "name"),
});
