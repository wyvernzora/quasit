/** One coherent answer of the server: what is edited as the draft has it, and the place of the answer among all of them. */
export interface SavedDraft<Values> {
  readonly installationId: string;
  /** Another one means that the server was restored, so nothing it said before can be ordered with what it says now. */
  readonly restoreEpoch: string;
  /** Of what is edited alone, which a save of anything else leaves as it is. */
  readonly versionId: string;
  /** Unsigned decimal text, which a number cannot hold exactly. */
  readonly visibleSeq: string;
  readonly values: Values;
}

/** What was typed, as it was typed, and how many edits led to it. */
interface Typed<Values> {
  readonly generation: number;
  readonly values: Values;
}

/** A save without an answer yet: whoever repeats it sends exactly this, since the first may have been applied. */
export interface Submission<Values> extends Typed<Values> {
  /** What the values were typed over when they were sent. */
  readonly base: SavedDraft<Values>;
}

/**
 * Values being edited over a draft that others change too. `original` is what they were typed over, `mine` the values
 * as typed, and `current` the newest that the server is known to hold.
 */
export interface Edits<Values> {
  readonly original: SavedDraft<Values>;
  /** The generation of `mine` that `original` holds. */
  readonly settled: number;
  readonly mine: Typed<Values>;
  readonly sent: Submission<Values> | undefined;
  /** What was sent and given up without a known end, until the draft is read with another version. */
  readonly lost: readonly Submission<Values>[];
  readonly current: SavedDraft<Values>;
  /** The generation that the server refused last. */
  readonly refused: number | undefined;
}

export const openEdits = <Values>(read: SavedDraft<Values>): Edits<Values> => ({
  original: read,
  settled: 0,
  mine: { generation: 0, values: read.values },
  sent: undefined,
  lost: [],
  current: read,
  refused: undefined,
});

/** Whether something typed is not known to be saved. */
export const isDirty = <Values>({ mine, settled }: Edits<Values>) => mine.generation !== settled;

/** Whether another version came under what was typed. While a save has no answer, the move may be that save. */
export const inConflict = <Values>(edits: Edits<Values>) =>
  isDirty(edits) && !edits.sent && edits.current.versionId !== edits.original.versionId;

/** Whether what was typed can be sent when the user asks for it. */
export const canSubmit = <Values>(edits: Edits<Values>) => isDirty(edits) && !edits.sent && !inConflict(edits);

/** Whether what was typed can be sent unasked, which the same refused values never are again. */
export const canAutosave = <Values>(edits: Edits<Values>) =>
  canSubmit(edits) && edits.refused !== edits.mine.generation;
