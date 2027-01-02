import type { SavedTarget } from "@quasit/api/internal";

import { draft, live } from "../saved/members.js";
import { settings } from "../saved/settings.js";

import { type Linked, targetName } from "./saved.js";

/** What the links of the draft lead to, as it was read last. */
export function linkedNow(): Linked {
  const { connections, builtins } = settings.snapshot().value ?? {};
  return { tasks: draft.snapshot().value?.tasks ?? new Map<never, never>(), connections, builtins };
}

/** What tells where a link of the draft or of what is live leads to, by its name of now. */
export function namesInEither() {
  const linked = linkedNow();
  const either = { ...linked, tasks: new Map([...(live.snapshot().value?.tasks ?? []), ...linked.tasks]) };
  return (target: SavedTarget) => targetName(target, either);
}
