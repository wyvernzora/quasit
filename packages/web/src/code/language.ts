import { javascript } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import type { Extension } from "@codemirror/state";

/** The language of a task file, by its extension: TypeScript, YAML or Markdown. */
export function language(path: string): Extension {
  if (path.endsWith(".ts")) {
    return [javascript({ typescript: true })];
  }
  if (path.endsWith(".yaml")) {
    return [yaml()];
  }
  if (path.endsWith(".md")) {
    return [markdown()];
  }
  return [];
}
