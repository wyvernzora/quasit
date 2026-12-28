import { execFile } from "node:child_process";

import { ClientError } from "../server/request.js";

/**
 * Run one read-only `git` command in the checkout at `checkout` and resolve with its output, or with undefined when it
 * exits with a status in `quiet`. The checkout is the user's own, so its configuration applies, ignore rules included,
 * except a file system monitor, which would start a program. No optional lock is taken, so the index is not rewritten.
 * Replacement objects are not used, as the server's git uses none, so a commit reads as the server reads it.
 */
export function checkoutGit(checkout: string, args: readonly string[], quiet: readonly number[] = []) {
  const flags = ["-C", checkout, "--no-pager", "-c", "core.fsmonitor=false"];
  const options = {
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" },
  } as const;
  return new Promise<Buffer | undefined>((resolve, reject) => {
    execFile("git", [...flags, ...args], options, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout);
        return;
      }
      if (typeof error.code === "number" && quiet.includes(error.code)) {
        resolve(undefined);
        return;
      }
      const line = stderr.toString("utf8").split("\n")[0]?.trim() ?? "";
      reject(new ClientError(`git ${String(args[0])} failed in ${checkout}` + (line ? ": " + line : "")));
    });
  });
}

/** The NUL-separated fields of `-z` output. */
export const fields = (output: Buffer) => output.toString("utf8").split("\0").slice(0, -1);
