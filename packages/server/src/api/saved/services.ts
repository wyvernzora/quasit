import type { CheckRules } from "../../saved/check/rules.js";
import type { SelectionChecks } from "../../saved/check/selection/checks.js";
import type { BodyReader } from "../../saved/input/reader.js";
import type { LiveInstallation } from "../../saved/install/live.js";
import type { Saving } from "../../saved/save/selection.js";
import type { Queryable } from "../../store/queryable.js";

/** Whether the principal may do one kind of thing, by what `session` reads. */
export type Right = (session: Queryable, principal: string) => Promise<boolean>;

/** What the routes of saved tasks are made of. Nothing of it comes from a request. */
export interface SavedServices {
  /** Who every request is from, since nobody is authenticated. */
  readonly principal: string;
  readonly installationId: string;
  readonly ready: () => boolean;
  /** The one of the process, which all that read bodies share. */
  readonly reader: BodyReader;
  readonly mayRead: Right;
  readonly saving: Saving;
  readonly rules: CheckRules;
  readonly live: Pick<LiveInstallation, "state">;
  readonly checks: Pick<SelectionChecks, "check">;
}
