import { draft } from "../saved/members.js";
import { settings } from "../saved/settings.js";

import type { Linked } from "./saved.js";

/** What the links of the draft lead to, as it was read last. */
export function linkedNow(): Linked {
  const { connections, builtins } = settings.snapshot().value ?? {};
  return { tasks: draft.snapshot().value?.tasks ?? new Map<never, never>(), connections, builtins };
}
