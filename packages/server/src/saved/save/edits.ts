import { authoredFields, oversizedCaseField, oversizedField } from "../commands/bounds.js";
import { SaveRefusal } from "../commands/refusal.js";
import type { Edit, EditCase, EditTask, Owner, TaskText } from "../commands/request.js";
import type { SaveCommand } from "../commands/accept.js";
import type { ObjectId } from "../identity/ids.js";

import type { CaseFields, TaskFields } from "./authored.js";
import { countMatches } from "./matches.js";
import type { SavedMembers } from "./membership.js";
import type { FailedPrecondition } from "./preconditions.js";
import { present, type ProposedDraft } from "./proposed.js";
import { fixturesOf, toolsOf } from "./retained.js";

interface Batch {
  readonly draft: ProposedDraft;
  readonly live: SavedMembers;
  readonly command: SaveCommand;
}

type Handler<Op extends Edit["op"]> = (
  edit: Extract<Edit, { op: Op }>,
  batch: Batch,
  index: number,
) => FailedPrecondition | undefined;

/** Asked after each edit, so that none reads a text past the bound that another edit of the request made. */
function oversized(fields: TaskFields | CaseFields, edit: number): FailedPrecondition | undefined {
  const field = "inputText" in fields ? oversizedCaseField(fields) : oversizedField(fields);
  return field && { precondition: "textBytes", edit, field };
}

const pointerTo = (index: number, field: string) => `/edits/${String(index)}/${field}`;

function ownerOf({ taskId, taskName }: Owner, { command }: Batch, index: number): ObjectId {
  if (taskId !== undefined) {
    return taskId;
  }
  const isOwner = (one: Edit) => one.op === "createTask" && one.name === taskName;
  const created = command.newIds[command.request.edits.findIndex(isOwner)];
  if (created === undefined) {
    throw new SaveRefusal("unknown_task", pointerTo(index, "taskName"));
  }
  return created;
}

/** What a new task has where its author says nothing. Without a contract it is unfinished, and none is made up. */
const unwritten = {
  driver: "typescript",
  options: "{}",
  description: "",
  inputSchemaText: "",
  outputSchemaText: "",
  limitsText: "{}",
} as const;

/** The texts that an edit gives, each as it is written. */
const givenTexts = (edit: Partial<TaskText>): Partial<TaskText> =>
  Object.fromEntries(authoredFields.flatMap(field => (edit[field] === undefined ? [] : [[field, edit[field]]])));

function editedFields(edit: Partial<Omit<EditTask, "op">>, fields: TaskFields, index: number) {
  const { driver, tools } = edit;
  return {
    ...(driver !== undefined && { driver }),
    ...givenTexts(edit),
    ...(tools !== undefined && { tools: toolsOf(tools, fields.tools, pointerTo(index, "tools")) }),
  };
}

function editedCase(edit: Partial<Omit<EditCase, "op">>, originals: CaseFields["fixtures"], index: number) {
  const { inputText, expectedOutputText, fixtures } = edit;
  return {
    ...(inputText !== undefined && { inputText }),
    ...(expectedOutputText !== undefined && { expectedOutputText }),
    ...(fixtures !== undefined && { fixtures: fixturesOf(fixtures, originals, pointerTo(index, "fixtures")) }),
  };
}

function removeTask({ draft }: Batch, taskId: ObjectId, cases: readonly { readonly caseId: string }[]) {
  draft.tasks.delete(taskId);
  cases.forEach(({ caseId }) => draft.cases.delete(caseId));
}

const handlers: { readonly [Op in Edit["op"]]: Handler<Op> } = {
  createTask(edit, batch, index) {
    const unedited = { ...unwritten, name: edit.name, source: edit.source, tools: [] };
    const fields = { ...unedited, ...editedFields(edit, unedited, index) };
    const id = present(batch.command.newIds[index]);
    batch.draft.tasks.set(id, fields);
    batch.draft.withNewJson.add(id);
    return oversized(fields, index);
  },
  editTask(edit, { draft }, index) {
    if (edit.options !== undefined) {
      draft.withNewJson.add(edit.taskId);
    }
    return oversized(
      draft.editTask(edit.taskId, fields => editedFields(edit, fields, index)),
      index,
    );
  },
  replace({ taskId, oldText, newText }, { draft }, index) {
    let matches = 0;
    const edited = draft.editTask(taskId, ({ source }) => {
      matches = countMatches(source, oldText);
      const start = source.indexOf(oldText);
      return { source: source.slice(0, start) + newText + source.slice(start + oldText.length) };
    });
    return matches === 1 ? oversized(edited, index) : { precondition: "oneMatch", taskId, edit: index, matches };
  },
  renameTask({ taskId, name }, { draft }, index) {
    return oversized(
      draft.editTask(taskId, () => ({ name })),
      index,
    );
  },
  deleteTask({ taskId, cases }, batch) {
    removeTask(batch, taskId, cases);
    return undefined;
  },
  discardTask({ taskId, cases }, batch) {
    const published = batch.live.tasks.find(({ id }) => id === taskId);
    if (published) {
      batch.draft.tasks.set(taskId, published);
    } else {
      removeTask(batch, taskId, cases);
    }
    return undefined;
  },
  createCase(edit, batch, index) {
    const { name, inputText } = edit;
    const unedited = { name, taskId: ownerOf(edit, batch, index), inputText, expectedOutputText: null, fixtures: [] };
    const fields = { ...unedited, ...editedCase(edit, [], index) };
    const id = present(batch.command.newIds[index]);
    batch.draft.cases.set(id, fields);
    batch.draft.withNewJson.add(id);
    return oversized(fields, index);
  },
  editCase(edit, { draft }, index) {
    if (edit.inputText !== undefined) {
      draft.withNewJson.add(edit.caseId);
    }
    return oversized(
      draft.editCase(edit.caseId, ({ fixtures }) => editedCase(edit, fixtures, index)),
      index,
    );
  },
  renameCase({ caseId, name }, { draft }, index) {
    return oversized(
      draft.editCase(caseId, () => ({ name })),
      index,
    );
  },
  moveCase(edit, batch, index) {
    const taskId = ownerOf(edit, batch, index);
    return oversized(
      batch.draft.editCase(edit.caseId, () => ({ taskId })),
      index,
    );
  },
  deleteCase({ caseId }, { draft }) {
    draft.cases.delete(caseId);
    return undefined;
  },
  discardCase({ caseId }, { draft, live }) {
    const published = live.cases.find(({ id }) => id === caseId);
    if (published) {
      draft.cases.set(caseId, published);
    } else {
      draft.cases.delete(caseId);
    }
    return undefined;
  },
  discardDraft(_edit, { draft, live }) {
    draft.replaceAll(live);
    return undefined;
  },
};

/** Applies the edits in their order, up to one that does not fit. What was applied before it is then of no use. */
export function applyEdits(batch: Batch): FailedPrecondition | undefined {
  for (const [index, edit] of batch.command.request.edits.entries()) {
    const failed = (handlers[edit.op] as Handler<Edit["op"]>)(edit, batch, index);
    if (failed) {
      return failed;
    }
  }
  return undefined;
}
