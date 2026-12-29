import { javascript } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import type { Extension } from "@codemirror/state";

const languages = new Map<string, () => Extension>([
  ["ts", () => javascript({ typescript: true })],
  ["js", () => javascript()],
  ["json", () => javascript()],
  ["yaml", () => yaml()],
  ["yml", () => yaml()],
  ["md", () => markdown()],
]);

/** The editor's support for a file's language, by its extension; none for a file shown as plain text. */
export const language = (path: string): Extension => languages.get(path.slice(path.lastIndexOf(".") + 1))?.() ?? [];
