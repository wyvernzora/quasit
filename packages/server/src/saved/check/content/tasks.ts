import { isDeepStrictEqual } from "node:util";

import type { LinkedBinding } from "../../link/target.js";
import { contractIn } from "../../prepare/contract.js";
import { decodeProduct, preparationAbis, type Product } from "../../prepare/product.js";
import { readDiagnostic } from "../../prepare/stored-outcome.js";
import type { TaskFields } from "../../save/authored.js";
import type { TaskRecord } from "../job.js";
import { storedTask } from "../stored-task.js";
import type { SubjectTask } from "../subject.js";

import type { TaskNotes } from "./notes.js";

export interface ReadTask {
  readonly notes: TaskNotes;
  /** What its author wrote, if it can be read. */
  readonly written?: TaskFields<LinkedBinding>;
  /** What it was prepared to, if it was and that can be read. */
  readonly product?: Product;
}

/** The product that a version was prepared to, or nothing for bytes that are not the selected ones of this server's ABI. */
export function storedProduct(
  bytes: Uint8Array,
  member: Pick<SubjectTask, "abi" | "product">,
  written: TaskFields<LinkedBinding>,
) {
  const { abi, product: digest } = member;
  const { driver } = written;
  if (digest === null || abi !== preparationAbis[driver]) {
    return undefined;
  }
  try {
    const product = decodeProduct(bytes, { driver, abi, digest });
    return isDeepStrictEqual({ ...product.contract }, contractIn(written)) ? product : undefined;
  } catch {
    return undefined;
  }
}

/** What an earlier preparation told the author, or nothing if it cannot be read. */
function refusalIn(bytes: Uint8Array, { id }: SubjectTask) {
  try {
    const { subject, code, message, line, column } = readDiagnostic(bytes, id);
    const place = { ...(line !== undefined && { line }), ...(column !== undefined && { column }) };
    return { code, message, field: subject.field, ...place };
  } catch {
    return undefined;
  }
}

/** Read what is stored of a task. Whatever cannot be read leaves the task partly checked, and blames nobody. */
export function readTask({ authored, product: bytes, diagnostic }: TaskRecord, member: SubjectTask): ReadTask {
  const written = storedTask(authored, member);
  const refusal = diagnostic && refusalIn(diagnostic, member);
  const product = written && bytes ? storedProduct(bytes, member, written) : undefined;
  const findings = written && refusal ? [refusal] : [];
  const notes: TaskNotes = { member, findings, unresolved: [], isPartial: !product };
  return { notes, ...(written && { written }), ...(product && { product }) };
}
