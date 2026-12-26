import { execFile } from "node:child_process";

import { codes, QuasitError } from "@quasit/core";

/** Room for one load of a large tasks/ tree in a single `ls-tree` or `cat-file` answer. */
const maxBuffer = 256 * 1024 * 1024;

/**
 * Run one `git` command against a git directory, the only way this package calls git. Most commands only read; the
 * rest write objects, a temporary index that `extra` names, or a ref. The repository is untrusted: its own config must
 * not run a program or change an answer, and nothing from the server's environment but `PATH` and `extra` reaches the
 * child. The README says why each setting is here. Exit statuses outside `statuses` reject with git's first line of
 * stderr.
 */
export function git(
  directory: string,
  args: readonly string[],
  input = "",
  statuses = [0],
  extra: Readonly<Record<string, string>> = {},
): Promise<{ status: number; stdout: Buffer; stderr: Buffer }> {
  const env = {
    ...extra,
    PATH: process.env.PATH ?? "",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: "",
    GIT_GRAFT_FILE: "/dev/null",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "advice.graftFileDeprecated",
    GIT_CONFIG_VALUE_0: "false",
  };
  const flags = ["--no-pager", "--git-dir=" + directory, "--work-tree=/"];
  const settings = [
    "safe.directory=" + directory,
    "core.fsmonitor=false",
    "core.hooksPath=/dev/null",
    "i18n.commitEncoding=UTF-8",
    "core.filesRefLockTimeout=1000",
    "core.splitIndex=false",
    "reftable.lockTimeout=1000",
  ];
  const config = settings.flatMap(setting => ["-c", setting]);
  const options = { env, cwd: "/", encoding: "buffer", maxBuffer } as const;
  return new Promise((resolve, reject) => {
    const child = execFile("git", [...flags, ...config, ...args], options, (error, stdout, stderr) => {
      const status = error ? error.code : 0;
      if (typeof status === "number" && statuses.includes(status)) {
        resolve({ status, stdout, stderr });
        return;
      }
      const line = stderr.toString("utf8").split("\n")[0]?.trim() ?? "";
      const fallback = typeof status === "number" ? "exited with " + String(status) : String(error?.message);
      const reason = line === "" ? fallback : line;
      reject(new QuasitError(codes.invalid, "git " + String(args[0]) + ": " + reason));
    });
    // A command that exits before reading its input closes the pipe; its exit status reports why.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });
}
