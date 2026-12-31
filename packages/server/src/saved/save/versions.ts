import type { TaskText } from "../commands/request.js";
import { currentName, refuseConnectionNames, type SetNames, setNames } from "../link/names.js";
import { linkTo, linkTools } from "../link/resolve.js";

import { type CaseFields, caseDigest, encodeCase, encodeTask, taskDigest, type TaskFields } from "./authored.js";
import { versionIdOf } from "./derived-id.js";
import { objectDiagnostics, type SavedDiagnostic } from "./diagnostic.js";
import type { SavedCase, SavedMembers, SavedTask } from "./membership.js";
import type { Observed } from "./observed.js";
import type { ProposedDraft } from "./proposed.js";

/** A version to store, which no set had before. The name and the driver repeat what is in `authored`. */
export interface NewTaskVersion {
  readonly member: SavedTask;
  readonly driver: TaskText["driver"];
  readonly authored: Uint8Array;
}

export interface NewCaseVersion {
  readonly member: SavedCase;
  readonly authored: Uint8Array;
}

export interface Versions {
  readonly members: SavedMembers;
  readonly newTasks: readonly NewTaskVersion[];
  readonly newCases: readonly NewCaseVersion[];
  /** Of the new versions alone, and of them only what an edit wrote. */
  readonly diagnostics: readonly SavedDiagnostic[];
}

/** Each task with the version it has, or the one it gets if its edits change anything. */
const withVersions = ({ tasks }: ProposedDraft, seed: string) =>
  Array.from(tasks, ([id, task]) =>
    "version" in task ? task : { id, version: versionIdOf(seed, "task", id), ...task },
  );

interface Making {
  readonly seed: string;
  readonly names: SetNames;
  /** Any other text was checked when it was saved, and to check one takes long. */
  readonly withNewJson: ReadonlySet<string>;
}

function newTask(
  { id, version, ...task }: TaskFields & Pick<SavedTask, "id" | "version">,
  { names, withNewJson }: Making,
) {
  const { name, driver, options } = task;
  const fields = { ...task, tools: linkTools(task.tools, names.targetOf) };
  fields.tools.forEach(tool => currentName(tool, name, names));
  const member = { id, version, name, digest: taskDigest(fields) };
  const subject = { kind: "task", taskId: id, field: "options" } as const;
  const diagnostics = withNewJson.has(id) ? objectDiagnostics(subject, options) : [];
  return { member, driver, authored: encodeTask(fields), diagnostics };
}

function newCase(id: string, one: CaseFields, { seed, names, withNewJson }: Making) {
  const { name, taskId, inputText } = one;
  const linked = one.fixtures.map(fixture => ({ ...fixture, link: linkTo(fixture.link, names.targetOf) }));
  const fields = { ...one, fixtures: linked };
  const authored = encodeCase(fields);
  const member = { id, taskId, name, version: versionIdOf(seed, "case", id), digest: caseDigest(authored) };
  const diagnostics = withNewJson.has(id) ? objectDiagnostics({ kind: "case", caseId: id }, inputText) : [];
  return { member, authored, diagnostics };
}

interface Made<Member> {
  readonly member: Member;
  readonly authored: Uint8Array;
  readonly diagnostics: readonly SavedDiagnostic[];
}

/** What was made, or only the member as it was if its edits came to nothing. */
function settled<Member extends SavedTask | SavedCase, New extends Made<Member>>(
  made: New,
  saved: readonly Member[],
  authored: Observed["authored"],
): { readonly member: Member; readonly made?: New } {
  const original = saved.find(({ id }) => id === made.member.id);
  const bytes = original && authored.get(original.version);
  return bytes && Buffer.compare(bytes, made.authored) === 0 ? { member: original } : { member: made.member, made };
}

/** Links and encodes what was edited, against the names of everything that is saved together. */
export function versionsOf(proposed: ProposedDraft, observed: Observed, seed: string): Versions {
  const { draft, authored, context } = observed;
  const { builtins, connections } = context;
  const versioned = withVersions(proposed, seed);
  refuseConnectionNames(connections);
  const names = setNames({ tasks: versioned, builtins, connections });
  const making = { seed, names, withNewJson: proposed.withNewJson };
  const tasks = versioned.map(task =>
    "digest" in task ? { member: task } : settled(newTask(task, making), draft.tasks, authored),
  );
  const cases = Array.from(proposed.cases, ([id, one]) =>
    "version" in one ? { member: one } : settled(newCase(id, one, making), draft.cases, authored),
  );
  const madeTasks = tasks.flatMap(({ made }) => (made ? [made] : []));
  const madeCases = cases.flatMap(({ made }) => (made ? [made] : []));
  return {
    members: { tasks: tasks.map(({ member }) => member), cases: cases.map(({ member }) => member) },
    newTasks: madeTasks.map(({ member, driver, authored: bytes }) => ({ member, driver, authored: bytes })),
    newCases: madeCases.map(({ member, authored: bytes }) => ({ member, authored: bytes })),
    diagnostics: [...madeTasks, ...madeCases].flatMap(({ diagnostics }) => diagnostics),
  };
}
