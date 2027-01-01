import type { ReadSelection } from "@quasit/api/internal";

import type { Queryable } from "../../store/queryable.js";
import { MissingRecords, readContents, type SizedVersion } from "../../store/saved/draft/contents.js";
import { readHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { hasSnapshot, selectedVersions, takenNames } from "../../store/saved/draft/selected.js";
import { activatedPair } from "../../store/saved/operations/live.js";
import { decodeCase, decodeTask } from "../save/authored.js";

import { type MemberList, memberList } from "./list.js";

/** The most bytes of the versions in one answer, which the server holds whole. */
const maxSelectionBytes = 16 * 1024 * 1024;

type Decoded<Fields> = Fields & { readonly id: string; readonly version: string };

/** What one snapshot has of what was asked for. */
export interface SelectedMembers {
  readonly list: MemberList | undefined;
  readonly tasks: readonly Decoded<ReturnType<typeof decodeTask>>[];
  readonly cases: readonly Decoded<ReturnType<typeof decodeCase>>[];
  readonly absentNames: readonly string[];
}

export type SelectionRead =
  | ({ readonly state: "read"; readonly heads: WorkspaceHeads; readonly snapshotId: string } & SelectedMembers)
  /** There is no such activation. */
  | { readonly state: "unknown" }
  /** Another snapshot is selected than the one that was seen. */
  | { readonly state: "stale"; readonly heads: WorkspaceHeads }
  | { readonly state: "too large" };

/** What the operation answers with, or nothing where a record that it needs is missing. */
async function unlessMissing<Value>(operation: Promise<Value>) {
  try {
    return await operation;
  } catch (error) {
    if (error instanceof MissingRecords) {
      return undefined;
    }
    throw error;
  }
}

async function decoded<Fields>(
  db: Queryable,
  kind: "task" | "case",
  versions: readonly (SizedVersion & { readonly id: string })[],
  decode: (authored: Uint8Array) => Fields,
) {
  const ids = new Map(versions.map(({ id, version }) => [version, id]));
  const members: Decoded<Fields>[] = [];
  for await (const { version, authored } of readContents(db, `quasit_${kind}_version`, versions)) {
    members.push({ ...decode(authored), id: ids.get(version) ?? "", version });
  }
  return members;
}

async function membersOf(
  db: Queryable,
  snapshotId: string,
  { taskIds, caseIds, names, list }: ReadSelection,
): Promise<SelectedMembers | "too large"> {
  const tasks = await selectedVersions(db, snapshotId, "task", taskIds);
  const cases = await selectedVersions(db, snapshotId, "case", caseIds);
  if ([...tasks, ...cases].reduce((sum, { bytes }) => sum + bytes, 0) > maxSelectionBytes) {
    return "too large";
  }
  const taken = await takenNames(db, snapshotId, names);
  return {
    list: list && (await memberList(db, snapshotId, list.after)),
    tasks: await decoded(db, "task", tasks, decodeTask),
    cases: await decoded(db, "case", cases, decodeCase),
    absentNames: names.filter(name => !taken.has(name)),
  };
}

async function selectedSnapshot(db: Queryable, { activationId }: ReadSelection, { draftId }: WorkspaceHeads) {
  if (activationId === undefined) {
    return draftId;
  }
  return (await unlessMissing(activatedPair(db, activationId)))?.snapshotId;
}

/** Whether the request goes on with another set than this one. */
const isOfAnother = ({ snapshotId, list }: ReadSelection, selected: string) =>
  [snapshotId, list?.after?.snapshotId].some(seen => seen !== undefined && seen !== selected);

/**
 * Read from one snapshot, which never changes, so nothing is locked. A snapshot that is not selected any more can go
 * in the middle of it, which is looked for at the end.
 */
export async function readSelection(db: Queryable, asked: ReadSelection): Promise<SelectionRead> {
  const heads = await readHeads(db);
  const snapshotId = await selectedSnapshot(db, asked, heads);
  if (snapshotId === undefined) {
    return { state: "unknown" };
  }
  if (isOfAnother(asked, snapshotId)) {
    return { state: "stale", heads };
  }
  const members = await unlessMissing(membersOf(db, snapshotId, asked));
  if (!(await hasSnapshot(db, snapshotId))) {
    return { state: "stale", heads: await readHeads(db) };
  }
  if (!members) {
    throw new MissingRecords();
  }
  return members === "too large" ? { state: members } : { state: "read", heads, snapshotId, ...members };
}
