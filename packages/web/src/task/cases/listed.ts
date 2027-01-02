import type { CaseVersion, SavedCase } from "@quasit/api/internal";

import { brokenText } from "../../cases/texts.js";
import { useRead } from "../../reads/use-read.js";
import { readCases } from "../../saved/members.js";

/** A case that is listed, whole once it is read, and why it cannot be run here if it cannot. */
export interface ListedCase {
  readonly version: CaseVersion;
  readonly whole: SavedCase | undefined;
  readonly fault?: string | undefined;
}

export const canRun = ({ whole, fault }: ListedCase) => whole !== undefined && !fault;

/** The cases that a task has among these, by name. */
export const casesOf = (taskId: string, cases: readonly CaseVersion[]) =>
  cases.filter(one => one.taskId === taskId).sort((one, other) => one.name.localeCompare(other.name));

/** These cases of the Draft, each whole once all are read. */
export function useListed(cases: readonly CaseVersion[]) {
  const key = cases.map(({ versionId }) => versionId).join();
  const { data, error, reload } = useRead(() => readCases(cases), cases.length > 0 ? key : undefined);
  const listed = cases.map((version): ListedCase => {
    const whole = data?.find(({ versionId }) => versionId === version.versionId);
    return { version, whole, fault: whole && brokenText(whole) };
  });
  return { listed, error, reload };
}
