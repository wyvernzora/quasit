import { shortName } from "../../../tasks/sets.js";

/** The name a test's case starts with. */
export const defaultName = (task: string, n: number) => shortName(task) + " test " + String(n);

const longest = 52;

/** The name of a case's file, without `.json`: what the case is called in a to z, 0 to 9 and hyphens, cut after a word. */
function slugOf(name: string) {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
  return (slug.length > longest ? slug.slice(0, longest).replace(/-[^-]*$/, "") : slug) || "case";
}

/** The file of each of `names` in the task's `cases/`, numbered on from 2 past those `taken` and one another. */
export function caseFiles(names: readonly string[], taken: (file: string) => boolean) {
  const files: string[] = [];
  for (const name of names) {
    const slug = slugOf(name);
    let file = slug + ".json";
    for (let n = 2; files.includes(file) || taken(file); n++) {
      file = slug + "-" + String(n) + ".json";
    }
    files.push(file);
  }
  return files;
}
