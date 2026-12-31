import {
  type FoundInterruption,
  type InterruptionReason,
  interruptionReasons,
} from "../../store/interruptions/store.js";

/** What of a run's saved steps speaks for each reason to interrupt it: where it is seen first, and how often. */
export class Evidence {
  readonly #found = new Map<InterruptionReason, FoundInterruption>();

  /** Called in the order of the positions. */
  note(reason: InterruptionReason, { position, path }: Pick<FoundInterruption, "position" | "path">) {
    const { count, ...first } = this.#found.get(reason) ?? { reason, position, path, count: 0 };
    this.#found.set(reason, { ...first, count: count + 1 });
  }

  /** Why the run is interrupted. One that saved no more than its discovery stopped there. */
  strongest(): FoundInterruption {
    const [first] = interruptionReasons.flatMap(reason => this.#found.get(reason) ?? []);
    return first ?? { reason: "ambiguous_stop", position: 0, path: "0", count: 1 };
  }
}
