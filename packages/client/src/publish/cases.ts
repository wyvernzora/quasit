import { join } from "node:path";

import { caseOf } from "../cases/files.js";
import { checkManifestName } from "../cases/manifest.js";
import { caseOrder, type FoundCase } from "../cases/search.js";
import { checkoutGit, fields } from "../checkout/git.js";
import type { Overlay } from "../checkout/overlay.js";
import { markers } from "../checkout/overlay-path.js";
import { ClientError } from "../server/request.js";

/**
 * The saved cases that a publish of `overlay` over `commit` holds: each regular `cases/*.json` file in the directory
 * of a `task.yaml` below `tasks/`, sorted by task and name, but none inside the `cases/` of a directory that holds a
 * task file, which the catalog's walk skips, so it finds no task there. Each is read as the publish sends it, the
 * overlay's text or the commit's, and never from the checkout at `root`, whose files may have changed since the
 * overlay was taken. A committed file is decoded as the catalog decodes it, so one that is not UTF-8 fails its case,
 * naming it. A case is named by its path in the checkout.
 */
export async function publishedCases(root: string, commit: string, overlay: Overlay): Promise<FoundCase[]> {
  const tree = await checkoutGit(root, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", "tasks"]);
  const files = publishedFiles(tree, overlay);
  const text = publishedText(root, commit, files);
  const found: FoundCase[] = [];
  for (const path of files.keys()) {
    const saved = savedCaseOf(path, files);
    if (saved === undefined) {
      continue;
    }
    const { directory, task, name } = saved;
    const read = async () => {
      checkManifestName(await text(directory + "/task.yaml"), join(root, directory), task);
      return caseOf(await text(path), join(root, path));
    };
    found.push({ task, name, read });
  }
  return found.sort(caseOrder);
}

/** The text of each file below tasks/, or undefined for one the commit holds and the overlay leaves. */
type PublishedFiles = ReadonlyMap<string, string | undefined>;

function publishedFiles(tree: Buffer | undefined, overlay: Overlay): PublishedFiles {
  const files = new Map<string, string | undefined>();
  for (const entry of fields(tree)) {
    const tab = entry.indexOf("\t");
    if (/^100(644|755) blob /.test(entry)) {
      files.set(entry.slice(tab + 1), undefined);
    }
  }
  for (const [path, text] of Object.entries(overlay)) {
    if (text === null) {
      files.delete(path);
    } else {
      files.set(path, text);
    }
  }
  return files;
}

function publishedText(root: string, commit: string, files: PublishedFiles) {
  return async (path: string) => {
    const changed = files.get(path);
    if (changed !== undefined) {
      return changed;
    }
    const bytes = (await checkoutGit(root, ["cat-file", "blob", `${commit}:${path}`])) ?? Buffer.of();
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      const file = `${JSON.stringify(path)} of the commit ${commit.slice(0, 12)}`;
      throw new ClientError(`The file ${file} could not be read as UTF-8 text`);
    }
  };
}

/** The task directory, task and name of the saved case at `path`, when the catalog's walk finds it there. */
function savedCaseOf(path: string, files: PublishedFiles) {
  const parts = path.split("/");
  const directory = parts.slice(0, -2).join("/");
  if (parts.length < 4 || parts.at(-2) !== "cases" || !path.endsWith(".json")) {
    return undefined;
  }
  if (!files.has(directory + "/task.yaml") || insideTaskCases(parts.slice(0, -2), files)) {
    return undefined;
  }
  return { directory, task: parts.slice(1, -2).join("/"), name: (parts.at(-1) ?? "").slice(0, -".json".length) };
}

const holdsTask = (directory: string, files: PublishedFiles) => markers.some(file => files.has(directory + "/" + file));

// Whether a directory lies inside a task's cases/, where the catalog's walk never looks for a task.
const insideTaskCases = (parts: readonly string[], files: PublishedFiles) =>
  parts.some((part, index) => part === "cases" && holdsTask(parts.slice(0, index).join("/"), files));
