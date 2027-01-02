import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** An inference task whose `model` selects what the fake driver does. */
export function inference(model: string, extra = "") {
  return `description: Fake inference\ndriver: inference\nmodel: ${model}\ninput: { type: object }\noutput: { type: object }\n${extra}`;
}

export async function put(workspace: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), content);
  }
}
