import type { ToolTypes } from "./generate.js";
import { inert } from "./schema.js";

export const inputKey = (index: number) => `i${String(index)}`;
export const outputKey = (index: number) => `o${String(index)}`;

const commentLines = (text: string) => inert(text).split(/\r\n|[\r\n\u2028\u2029]/);
const docComment = (text: string) =>
  text
    ? `    /**\n${commentLines(text)
        .map(line => `     * ${line}\n`)
        .join("")}     */\n`
    : "";
const refusingPinned = (keys: readonly string[] = []) =>
  keys.length ? " & { " + keys.map(key => `readonly ${JSON.stringify(key)}?: never;`).join(" ") + " }" : "";

function toolSignature(names: ReadonlyMap<string, string>, index: number, pinned: readonly string[] | undefined) {
  const input = names.get(inputKey(index));
  const output = names.get(outputKey(index));
  return input && output
    ? `(input: ${input}${refusingPinned(pinned)}) => Promise<${output}>`
    : "(input: unknown) => Promise<unknown>";
}

export function contextDeclaration(tools: readonly ToolTypes[], names: ReadonlyMap<string, string>) {
  const methods = tools.map(({ alias, description, pinned }, index) => {
    const signature = toolSignature(names, index, pinned);
    // A quoted name is a property whatever the alias, even `new`; the sandbox freezes `tools`.
    return docComment(description) + "    readonly " + JSON.stringify(alias) + ": " + signature + ";\n";
  });
  return "export type Context = {\n  readonly tools: {\n" + methods.join("") + "  };\n};\n";
}
