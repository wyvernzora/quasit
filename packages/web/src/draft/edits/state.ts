/** One coherent answer of the server: its two heads, the place of the answer among all of them, and the draft's values. */
export interface SavedDraft<Values> {
  readonly installationId: string;
  /** Another one means that the server was restored, so nothing it said before can be ordered with what it says now. */
  readonly restoreEpoch: string;
  readonly draftId: string;
  readonly liveId: string;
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
  readonly requestId: string;
  /** What the values were typed over when they were sent. */
  readonly base: SavedDraft<Values>;
}

/** Why nothing is sent: another installation or epoch answered. A read that begins now can end it. */
export interface Handshake<Values> {
  /** What was read since, the read that ends it aside. */
  readonly seen: readonly SavedDraft<Values>[];
  /** The last read begun to end it, and how many of `seen` came before it. */
  readonly begun?: { readonly requestId: string; readonly after: number };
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
  readonly current: SavedDraft<Values>;
  /** The generation that the server refused last. */
  readonly refused: number | undefined;
  readonly handshake: Handshake<Values> | undefined;
}

export const openEdits = <Values>(read: SavedDraft<Values>): Edits<Values> => ({
  original: read,
  settled: 0,
  mine: { generation: 0, values: read.values },
  sent: undefined,
  current: read,
  refused: undefined,
  handshake: undefined,
});

/** Whether something typed is not known to be saved. */
export const isDirty = <Values>({ mine, settled }: Edits<Values>) => mine.generation !== settled;

/** Whether the draft moved under what was typed. While a save has no answer, the move may be that save. */
export const inConflict = <Values>(edits: Edits<Values>) =>
  isDirty(edits) && !edits.sent && edits.current.draftId !== edits.original.draftId;

/** Whether what was typed can be sent when the user asks for it. */
export const canSubmit = <Values>(edits: Edits<Values>) =>
  isDirty(edits) && !edits.sent && !edits.handshake && !inConflict(edits);

/** Whether what was typed can be sent unasked, which the same refused values never are again. */
export const canAutosave = <Values>(edits: Edits<Values>) =>
  canSubmit(edits) && edits.refused !== edits.mine.generation;
