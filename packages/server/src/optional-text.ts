import { readFile } from "node:fs/promises";

/** The text of an optional file in a working tree, or undefined when there is none. */
export async function optionalText(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
