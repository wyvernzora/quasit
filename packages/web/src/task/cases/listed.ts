import type { CaseVersion, SavedCase } from "@quasit/api/internal";

/** A case of the tab, whole once it is read, and why it cannot be run here if it cannot. */
export interface ListedCase {
  readonly version: CaseVersion;
  readonly whole: SavedCase | undefined;
  readonly fault?: string | undefined;
}

export const canRun = ({ whole, fault }: ListedCase) => whole !== undefined && !fault;
