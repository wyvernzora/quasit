import { ReplayError } from "@quasit/core";

import { type NamedStep, stepTags } from "../step-name.js";

import type { Evidence } from "./evidence.js";
import { isPair, isPaired, unpaired } from "./scan.js";

/** A saved step at its position after the discovery. */
export interface TreeStep {
  readonly position: number;
  readonly step: NamedStep;
  /** An open that says its call was refused. */
  readonly isRefused: boolean;
  /** An end that says its call succeeded. */
  readonly isSuccess: boolean;
}

interface Call {
  readonly open: TreeStep;
  readonly isLeaf: boolean;
  isEntered: boolean;
  isClosed: boolean;
  /** How many of the tasks it called are not closed. */
  unclosedTasks: number;
}

export const rootPath = "0";

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

const callOpenedBy = (open: TreeStep): Call => ({
  open,
  isLeaf: isPaired(open.step.tag),
  isEntered: false,
  isClosed: false,
  unclosedTasks: 0,
});

const misplaced = ({ position, step: { tag, path } }: TreeStep) =>
  new ReplayError(`The saved steps are not those of one run at position ${String(position)}: ${tag} of ${path}`);

/**
 * The calls of a run as its saved steps, added in their order, show them. Refuses with a `ReplayError` a step that no
 * attempt can have saved after those before it. The steps of calls made side by side are stored at the same time, so
 * one of them can be missing before another. But a step is stored only once those that it needs are: the open of its
 * call, its caller's entry, its task's own if that succeeded, and the ends of the tasks that its task called.
 */
export class CallTree {
  readonly #evidence: Evidence;
  readonly #calls = new Map<string, Call>();
  /** The open of a tool's call, or a request to a model, right before, whose result belongs at the next position. */
  #unanswered: TreeStep | undefined;
  #lastPosition = 0;
  #hasGap = false;

  constructor(evidence: Evidence) {
    this.#evidence = evidence;
  }

  /** Whether the root has ended. */
  get isClosed() {
    return this.#calls.get(rootPath)?.isClosed === true;
  }

  /** Whether a position before the last step was left out. */
  get hasGap() {
    return this.#hasGap;
  }

  add(at: TreeStep) {
    this.#advanceTo(at);
    const open = this.#unanswered;
    this.#unanswered = undefined;
    if (open && at.position === open.position + 1) {
      if (!isPair(open.step, at.step)) {
        throw unpaired(open.position, open.step);
      }
      return;
    }
    if (open) {
      this.#noteUnanswered(open);
    }
    this.#follow(at);
  }

  /** Note what is left open. Nothing can be added after this. */
  end() {
    if (this.#unanswered) {
      this.#noteUnanswered(this.#unanswered);
    }
    for (const [path, { open, isLeaf, isClosed }] of this.#calls) {
      if (!isLeaf && !isClosed) {
        this.#evidence.note("ambiguous_stop", { position: open.position, path });
      }
    }
  }

  #noteUnanswered({ position, step: { path } }: TreeStep) {
    this.#evidence.note("unanswered_call", { position, path });
  }

  #advanceTo(at: TreeStep) {
    if (at.position <= this.#lastPosition || this.isClosed) {
      throw misplaced(at);
    }
    this.#hasGap ||= at.position !== this.#lastPosition + 1;
    this.#lastPosition = at.position;
  }

  #follow(at: TreeStep) {
    switch (at.step.tag) {
      case stepTags.taskOpen:
      case stepTags.leafOpen:
      case stepTags.ask:
        this.#open(at);
        return;
      case stepTags.taskEnter:
        this.#enter(at);
        return;
      case stepTags.taskClose:
        this.#close(at);
        return;
      default:
        throw unpaired(at.position, at.step);
    }
  }

  #open(at: TreeStep) {
    const { path, tag } = at.step;
    const isLeaf = isPaired(tag);
    const isRoot = path === rootPath;
    if (this.#calls.has(path) || isRoot !== (at.position === 1) || (isRoot && isLeaf)) {
      throw misplaced(at);
    }
    if (!isRoot) {
      this.#addTo(this.#callAt(parentOf(path), at), at);
    }
    this.#calls.set(path, callOpenedBy(at));
    this.#unanswered = isLeaf ? at : undefined;
  }

  #addTo(parent: Call, at: TreeStep) {
    // Nor was a tool's call entered, or a refused one.
    if (!parent.isEntered || parent.isClosed) {
      throw misplaced(at);
    }
    parent.unclosedTasks += at.step.tag === stepTags.taskOpen ? 1 : 0;
  }

  #enter(at: TreeStep) {
    const call = this.#ongoing(at);
    const isOther = call.open.step.digest !== at.step.digest;
    if (isOther || call.isEntered || call.open.isRefused) {
      throw misplaced(at);
    }
    call.isEntered = true;
  }

  #close(at: TreeStep) {
    const call = this.#ongoing(at);
    if (call.unclosedTasks > 0 || (at.isSuccess && !call.isEntered)) {
      throw misplaced(at);
    }
    call.isClosed = true;
    const parent = this.#calls.get(parentOf(at.step.path));
    if (parent) {
      parent.unclosedTasks -= 1;
    }
  }

  /** The task that the step is of, which has not ended. Then its caller has not either. */
  #ongoing(at: TreeStep) {
    const call = this.#callAt(at.step.path, at);
    if (call.isLeaf || call.isClosed) {
      throw misplaced(at);
    }
    return call;
  }

  #callAt(path: string, at: TreeStep) {
    const call = this.#calls.get(path);
    if (!call) {
      throw misplaced(at);
    }
    return call;
  }
}
