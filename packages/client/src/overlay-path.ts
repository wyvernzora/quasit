/** The task files the server's drivers read: the manifest and the TypeScript and inference implementations. */
const markers = new Set(["task.yaml", "task.ts", "task.md"]);

/** A directory name as the catalog accepts one. */
const segment = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

/**
 * Whether the server's overlay rule accepts a path from the workspace root: `tasks/` or `workflows/`, then one to 32
 * directory names, none of them `cases`, then a task file, in at most 1,024 UTF-8 bytes. The catalog's own rule is
 * restated here so that the client does not depend on the catalog; a test of the server package keeps the two in step.
 */
export function overlayPath(path: string) {
  const [root, ...directories] = path.split("/");
  const file = directories.pop() ?? "";
  return (
    (root === "tasks" || root === "workflows") &&
    markers.has(file) &&
    directories.length > 0 &&
    directories.length <= 32 &&
    directories.every(directory => directory !== "cases" && segment.test(directory)) &&
    Buffer.byteLength(path, "utf8") <= 1024
  );
}
