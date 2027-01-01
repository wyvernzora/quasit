import { canSubmit, type Edits, isDirty, type SavedDraft } from "./state.js";

/**
 * What happens to values being edited. One of `saved`, `refused` and `unknown` ends the one save that is `sent`. While
 * it may still be repeated as it is, it has no end.
 */
export type EditEvent<Values> =
  | { readonly type: "edited"; readonly changes: Partial<Values> }
  | { readonly type: "submitted" }
  | { readonly type: "saved"; readonly generation: number; readonly accepted: SavedDraft<Values> }
  | { readonly type: "refused" | "unknown" }
  | { readonly type: "read"; readonly read: SavedDraft<Values> };

type History = Pick<SavedDraft<unknown>, "installationId" | "restoreEpoch">;

export function reduceEdits<Values extends object>(edits: Edits<Values>, event: EditEvent<Values>): Edits<Values> {
  switch (event.type) {
    case "edited":
      return edit(edits, event.changes);
    case "submitted":
      return submit(edits);
    case "saved":
      return settle(edits, event.generation, event.accepted);
    case "refused":
      return edits.sent ? { ...edits, sent: undefined, refused: edits.sent.generation } : edits;
    case "unknown":
      return edits.sent ? { ...giveUp(edits), refused: edits.sent.generation } : edits;
    case "read":
      return receive(edits, event.read);
  }
}

/** End a conflict with the values that the user chose, over the current ones, which may be those. Nothing sent counts. */
export function resolveConflict<Values>(edits: Edits<Values>, values: Values): Edits<Values> {
  const { current, mine, settled } = edits;
  const generation = mine.generation + 1;
  return {
    ...{ ...edits, original: current, mine: { generation, values }, sent: undefined, lost: [] },
    settled: values === current.values ? generation : settled,
  };
}

function edit<Values>(edits: Edits<Values>, changes: Partial<Values>): Edits<Values> {
  const { generation, values } = edits.mine;
  const isSame = (Object.keys(changes) as (keyof Values)[]).every(key => changes[key] === values[key]);
  return isSame ? edits : { ...edits, mine: { generation: generation + 1, values: { ...values, ...changes } } };
}

function submit<Values>(edits: Edits<Values>): Edits<Values> {
  if (!canSubmit(edits)) {
    return edits;
  }
  const { generation, values } = edits.mine;
  return { ...edits, sent: { generation, base: edits.original, values: structuredClone(values) } };
}

/** A save of `generation` is known to be applied: by its answer, or as the draft was read with what it sent. */
function settle<Values>(edits: Edits<Values>, generation: number, accepted: SavedDraft<Values>): Edits<Values> {
  const { sent, lost, current } = edits;
  if (![sent, ...lost].some(each => each?.generation === generation)) {
    return edits;
  }
  return follow({
    ...{ ...edits, sent: undefined, lost: [], refused: undefined, settled: generation, original: accepted },
    current: isNewer(accepted, current) ? accepted : current,
  });
}

const giveUp = <Values>(edits: Edits<Values>): Edits<Values> =>
  edits.sent ? { ...edits, sent: undefined, lost: [...edits.lost, edits.sent] } : edits;

/** Of two answers of one place the read wins. What was sent before a restore is given up. */
function receive<Values>(edits: Edits<Values>, read: SavedDraft<Values>): Edits<Values> {
  if (!sameHistory(edits.current, read)) {
    return follow({ ...giveUp(edits), refused: undefined, current: read });
  }
  return isNewer(edits.current, read) ? edits : follow({ ...edits, current: read });
}

/** Take the current draft as the original where that loses nothing typed and hides no change under it. */
function follow<Values>(edits: Edits<Values>): Edits<Values> {
  const { current, mine, original } = edits;
  if (!isDirty(edits)) {
    return { ...edits, original: current, mine: { ...mine, values: current.values } };
  }
  return current.versionId === original.versionId ? { ...edits, original: current } : edits;
}

export const sameHistory = (one: History, other: History) =>
  one.installationId === other.installationId && one.restoreEpoch === other.restoreEpoch;

const isNewer = (one: SavedDraft<unknown>, other: SavedDraft<unknown>) =>
  BigInt(one.visibleSeq) > BigInt(other.visibleSeq);
