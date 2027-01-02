/** A manifest of a TypeScript task, with `tools` as YAML lines under `tools:`. */
export function manifest(input: string, output: string, tools = "") {
  return `description: A task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${tools ? "tools:\n" + tools : ""}`;
}

/** A `tools` entry binding `alias` to `target`, with further YAML lines at its indentation. */
export const binding = (alias: string, target: string, ...lines: string[]) =>
  `  - alias: ${alias}\n    target: ${target}\n` + lines.map(line => "    " + line + "\n").join("");
