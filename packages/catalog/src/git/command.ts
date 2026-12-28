import { execFile, type ExecFileException } from "node:child_process";

import { codes, QuasitError } from "@quasit/core";

/** Room for one load of a large tasks/ tree in a single `ls-tree` or `cat-file` answer. */
const maxBuffer = 256 * 1024 * 1024;

/** The error of a git command that failed: its message quotes what git printed, which may name paths on disk. */
export class GitError extends QuasitError {
  override name = "GitError";
}

export interface GitOptions {
  readonly input?: string;
  /** The exit statuses that resolve; any other rejects. */
  readonly statuses?: readonly number[];
  readonly environment?: Readonly<Record<string, string>>;
}

export interface GitOutput {
  status: number;
  stdout: Buffer;
  stderr: Buffer;
}

function childEnvironment(environment: Readonly<Record<string, string>>) {
  return {
    ...environment,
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
}

function gitFlags(directory: string) {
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
  return [...flags, ...config];
}

function failureReason(status: string | number | null | undefined, error: ExecFileException | null, stderr: Buffer) {
  const line = stderr.toString("utf8").split("\n")[0]?.trim() ?? "";
  const fallback = typeof status === "number" ? "exited with " + String(status) : String(error?.message);
  return line === "" ? fallback : line;
}

/**
 * Run one `git` command against a git directory, the only way this package calls git. Most commands only read; the
 * rest write objects, a temporary index that `environment` names, or a ref. The repository is untrusted: its own config
 * must not run a program or change an answer, and nothing from the server's environment but `PATH` and `environment`
 * reaches the child. The README says why each setting is here. Exit statuses outside `statuses` reject with git's first
 * line of stderr, as a `GitError`.
 */
export function git(directory: string, args: readonly string[], options: GitOptions = {}): Promise<GitOutput> {
  const { input = "", statuses = [0], environment = {} } = options;
  const execution = { env: childEnvironment(environment), cwd: "/", encoding: "buffer", maxBuffer } as const;
  const command = [...gitFlags(directory), ...args];
  return new Promise((resolve, reject) => {
    const child = execFile("git", command, execution, (error, stdout, stderr) => {
      const status = error ? error.code : 0;
      if (typeof status === "number" && statuses.includes(status)) {
        resolve({ status, stdout, stderr });
        return;
      }
      reject(new GitError(codes.invalid, "git " + String(args[0]) + ": " + failureReason(status, error, stderr)));
    });
    // A command that exits before reading its input closes the pipe; its exit status reports why.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });
}
