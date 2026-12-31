import {
  applicationName,
  isQueryTimeout,
  readStoredError,
  readStoredValue,
  savedSteps,
  type StoredOperation,
  storedOperations,
} from "../library.js";
import { type Reading, readPatiently, refuseStopped } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { safeFailure } from "../safe-failure.js";
import type { Operation } from "../sealed-record.js";

const waiting = { msg: "run waiting for its saved steps", code: "saved_steps_timeout" };

/** A step that the run has saved, with what it answered, still sealed. */
export interface SavedOperation extends Operation {
  readonly sealed: string;
}

/**
 * The steps that the run has saved, in their order, however long the database takes to answer. Only the library's query
 * timeout is waited out: a lost connection is the library's to retry. One is read at a time, since each can be as large
 * as the run's limit allows. Records no step.
 */
export async function* savedOperations(id: string, reading: Reading): AsyncGenerator<SavedOperation, void> {
  for (let offset = 0; ; offset += 1) {
    const read = () => storedOperations(id, 1, offset);
    const [row] = await readPatiently(id, { read, isPassing: isQueryTimeout, waiting }, reading);
    // The steps are those of another attempt if one took the run over while they were read.
    await refuseStopped(id, reading);
    if (!row) {
      return;
    }
    yield await savedOperation(id, row);
  }
}

async function savedOperation(id: string, row: StoredOperation): Promise<SavedOperation> {
  const { function_id: position, function_name: name, output, error, serialization } = row;
  // Of a step that failed the library keeps an error, and of any other an output.
  if (!isOwn(id, row) || (output === null) === (error === null)) {
    throw new RecordRefusal(refusalCodes.unreadable);
  }
  if (error !== null) {
    throw refusalOf(position, await decoded(readStoredError(error, serialization)));
  }
  const sealed = await decoded(readStoredValue(output, serialization));
  if (typeof sealed !== "string") {
    throw new RecordRefusal(refusalCodes.unreadable);
  }
  return { position, name: name ?? "", sealed };
}

/** The server starts no child of a run, and the row of one holds no frame. */
const isOwn = (id: string, row: StoredOperation) =>
  row.workflow_uuid === id && row.child_workflow_id === null && row.application_name === applicationName;

/** The library's own error for what it cannot decode can quote it. */
const decoded = <T>(value: Promise<T>) =>
  value.catch(() => {
    throw new RecordRefusal(refusalCodes.unreadable);
  });

/**
 * Why a run ends that saved this error in place of a step. The refusal of its record is kept. Any other code is of the
 * step alone and no outcome of the run, not even that its time was over.
 */
function refusalOf(position: number, error: unknown) {
  const { code } = safeFailure(error);
  const refused = Object.values(refusalCodes).find(known => known === code);
  return refused ? new RecordRefusal(refused) : new Error(`The saved step ${String(position)} is a failure`);
}

/** The names of the steps the run has saved, by their number, however long the database takes to answer. */
export const awaitSavedSteps = (id: string, reading: Reading) =>
  readPatiently(id, { read: () => savedSteps(id), isPassing: isQueryTimeout, waiting }, reading);
