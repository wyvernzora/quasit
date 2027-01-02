import type { IconName } from "../controls/icons.js";

/** One box of what a task may call: a target once however many aliases bind it. */
export interface CallNode {
  readonly target: string;
  readonly title: string;
  readonly sub: string;
  readonly icon: IconName;
  /** What its page is found by when the target is a task. */
  readonly task?: string;
  /** A task that does not load, so what running it does is not known. */
  readonly unloaded?: true;
  /** For a server's own tool, which has no page. */
  readonly builtIn?: true;
  /** A tool that may change something, whose line the design draws in amber. */
  readonly writes?: true;
  /** A tool of a connection that is broken or did not answer. */
  readonly broken?: true;
}
