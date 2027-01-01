import type { Queryable } from "../../store/queryable.js";
import type { SaveContext } from "../save/observed.js";

import { type CheckContext, contextIdOf } from "./context.js";
import type { ExplicitScope, SaveScope } from "./queue.js";

/** What a decision on a check goes by besides the saved tables. Both read with `session`, in its transaction. */
export interface CheckRules {
  /** Whether the actor may have saved selections checked. */
  readonly mayCheck: (session: Queryable, actor: string) => Promise<boolean>;
  /**
   * What a check of this scope is made in now, but for what a test may do, which `contextFor` adds. Its `settings.id`
   * is that of a stored version of the settings, which evidence refers to.
   */
  readonly contextOf: (
    session: Queryable,
    scope: ExplicitScope | Pick<SaveScope, "kind">,
  ) => Promise<Omit<CheckContext, "test">>;
}

/** All that a check of this scope is made in now. What a test may do is in it just as the scope has it. */
export async function contextFor(
  { contextOf }: Pick<CheckRules, "contextOf">,
  session: Queryable,
  scope: ExplicitScope | SaveScope,
): Promise<CheckContext> {
  const context = await contextOf(session, scope);
  return scope.kind === "test" ? { ...context, test: scope.test } : context;
}

/**
 * What a save goes by, for `contextOf` of its `Saving`. It is the context that the check of the save is made in, under
 * the same ID, so that the check need not be of every task.
 */
export const saveContextOf =
  ({ contextOf }: Pick<CheckRules, "contextOf">) =>
  async (session: Queryable): Promise<SaveContext> => {
    const context = await contextOf(session, { kind: "save" });
    const { builtins, connections } = context;
    return { contextId: contextIdOf(context), builtins, connections };
  };
