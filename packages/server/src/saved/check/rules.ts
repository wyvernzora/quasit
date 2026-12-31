import type { Queryable } from "../../store/queryable.js";

import type { CheckContext } from "./context.js";
import type { CheckRequest } from "./queue.js";

/** What a decision on a check goes by besides the saved tables. Both read with `session`, in its transaction. */
export interface CheckRules {
  /** Whether the actor may have saved selections checked. */
  readonly mayCheck: (session: Queryable, actor: string) => Promise<boolean>;
  /** What a check of this scope is made in now. It names the test's permissions and fixtures for a test alone. */
  readonly contextOf: (session: Queryable, scope: CheckRequest["scope"]) => Promise<CheckContext>;
}
