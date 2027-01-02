import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import { acceptSave, issueSaveWindow } from "../../../src/saved/commands/accept.js";
import type { SaveRequest } from "../../../src/saved/commands/request.js";
import type { ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import { BodyReader } from "../../../src/saved/input/reader.js";
import type { LinkedBinding } from "../../../src/saved/link/target.js";
import { caseDigest, type CaseFields, encodeCase, encodeTask, taskDigest } from "../../../src/saved/save/authored.js";
import type { SavedMembers } from "../../../src/saved/save/membership.js";
import type { Observed } from "../../../src/saved/save/observed.js";
import { prepareSave } from "../../../src/saved/save/prepare.js";
import { fakeKey } from "../fake-key.js";

import { producer } from "./body-streams.js";
import { byIds, labelNamed } from "./by-name.js";
import { plainContract } from "./contract.js";
import { observedAt, saveBreakingCaller } from "./examples.js";

export const key = fakeKey(7);
export const authority = { principal: "someone@example.test", installationId: "i1" };
export const requestWindow = issueSaveWindow(key, {
  restoreEpoch: "1",
  principal: authority.principal,
  now: observedAt,
});

export type Sent = Partial<Omit<SaveRequest, "edits">> & { readonly edits: readonly unknown[] };

/** The request of the first example, with a real window, no edits of its own and what is given in its place. */
export function requestText(sent: Sent) {
  const { request } = saveBreakingCaller;
  const requestId = requestIdOf(requestWindow, "nonce-1");
  return JSON.stringify({ ...request, requestId, versions: [], ...sent });
}

export const accept = (body: string, by = authority) =>
  acceptSave(new BodyReader(), { signal: new AbortController().signal, stream: producer([body]).stream }, by);

export const id = (text: string) => text as ObjectId;
export const version = (text: string) => text as VersionId;
export const taskAt = (taskId: string, versionId = `${taskId}-v1`) => ({
  taskId: id(taskId),
  versionId: version(versionId),
});
export const caseAt = (caseId: string, versionId = `${caseId}-v1`) => ({ caseId, versionId: version(versionId) });

interface TaskGiven {
  readonly id: string;
  /** The ID, unless it is given, with its set as in `<set>/<name>`. */
  readonly name?: string;
  readonly version?: string;
  readonly source?: string;
  readonly options?: string;
  readonly contract?: Readonly<Partial<Record<keyof typeof plainContract, string>>>;
  readonly tools?: readonly LinkedBinding[];
}

/** The least that a case has beside its name and its owner. */
export const plainCase = { inputText: "{}", expectedOutputText: null, fixtures: [] } as const;

interface CaseGiven {
  readonly id: string;
  readonly taskId: string;
  readonly name: string;
  readonly version?: string;
  readonly inputText?: string;
  readonly expectedOutputText?: string;
  readonly fixtures?: CaseFields["fixtures"];
}

interface SetGiven {
  readonly tasks?: readonly TaskGiven[];
  readonly cases?: readonly CaseGiven[];
}

/** The set with the bytes of each version. */
export function stored({ tasks = [], cases = [] }: SetGiven) {
  const authored = new Map<VersionId, Uint8Array>();
  const members: SavedMembers = {
    tasks: tasks.map(
      ({ source = "export default () => 1;\n", options = "{}", tools = [], contract, id: taskId, version: given }) => {
        const fields = { driver: "typescript" as const, source, options, tools, ...plainContract, ...contract };
        const saved = version(given ?? `${taskId}-v1`);
        authored.set(saved, encodeTask(fields));
        return { id: id(taskId), version: saved, digest: taskDigest(fields) };
      },
    ),
    cases: cases.map(({ name, taskId, version: given, id: caseId, ...one }) => {
      const bytes = encodeCase({ ...plainCase, ...one, name, taskId: id(taskId) });
      const saved = version(given ?? `${caseId}-v1`);
      authored.set(saved, bytes);
      return { id: caseId, taskId: id(taskId), name, version: saved, digest: caseDigest(bytes) };
    }),
  };
  return { members, authored };
}

interface Given extends SetGiven {
  readonly live?: SetGiven;
  readonly heads?: Partial<Observed["heads"]>;
  readonly context?: Partial<Observed["context"]>;
  readonly automationSets?: Observed["automationSets"];
}

/** The names of the tasks, and the sets that these tell. */
function labelsOf(tasks: readonly TaskGiven[]): Observed["labels"] {
  const labels = tasks.map(({ id: taskId, name = taskId }) => ({ taskId, name, label: labelNamed(name) }));
  const sets = labels.flatMap(({ name, label: { setId } }) =>
    setId === null ? [] : [[setId, name.slice(0, name.indexOf("/"))] as const],
  );
  return { sets: new Map(sets), tasks: new Map(labels.map(({ taskId, label }) => [taskId, label])) };
}

/** The draft of the first example's heads, with these members, none of them live unless they are given. */
export function observe({ live = {}, heads, context, automationSets = [], ...draft }: Given): Observed {
  const { members, authored } = stored(draft);
  return {
    heads: { draftId: "d41", liveId: "a40", draftSeq: 41n, codeSeq: 41n, ...heads },
    draft: members,
    live: stored(live).members,
    authored,
    context: { contextId: "x1", ...context },
    labels: labelsOf([...(live.tasks ?? []), ...(draft.tasks ?? [])]),
    automationSets,
  };
}

/** The same draft after a save of `command`, as another command observes it. */
export function savedOver(observed: Observed, { members, newTasks, newCases, labels }: Prepared): Observed {
  const written = [...newTasks, ...newCases].map(({ member, authored }) => [member.version, authored] as const);
  const { sets, tasks } = observed.labels;
  const given = {
    sets: new Map([...sets, ...labels.flatMap(one => (one.kind === "set" ? [[one.id, one.name] as const] : []))]),
    tasks: new Map([...tasks, ...labels.flatMap(one => (one.kind === "task" ? [[one.id, one] as const] : []))]),
  };
  return { ...observed, draft: members, authored: new Map([...observed.authored, ...written]), labels: given };
}

type Prepared = Extract<ReturnType<typeof prepareSave>, { state: "prepared" }>;

/** The edits are as `byIds` takes them. */
export const prepare = async ({ edits, ...sent }: Sent, observed: Observed) =>
  prepareSave(
    await accept(requestText({ ...sent, edits: byIds(edits, undefined, new Set(observed.labels.sets.keys())) })),
    observed,
  );

/** What comes of edits that fit. */
export async function prepared(sent: Sent, observed: Observed) {
  const preparation = await prepare(sent, observed);
  if (preparation.state !== "prepared") {
    throw new Error("Not prepared: " + JSON.stringify(preparation.failed));
  }
  return preparation;
}
