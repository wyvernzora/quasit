import { canSubmit, type Edits, type Handshake, isDirty, type SavedDraft } from "./state.js";

interface Answer {
  readonly requestId: string;
  readonly generation: number;
}

/**
 * What happens to values being edited. A save that got no answer is no event: it stays sent, to be repeated as it is.
 * So does one accepted during a handshake that then finds the same history, since that answer was not counted.
 * A refused save brings the draft that it lost to, if that is why.
 */
export type EditEvent<Values> =
  | { readonly type: "edited"; readonly changes: Partial<Values> }
  | { readonly type: "submitted"; readonly requestId: string }
  | ({ readonly type: "saved"; readonly accepted: SavedDraft<Values> } & Answer)
  | ({ readonly type: "refused"; readonly current?: SavedDraft<Values> } & Answer)
  | { readonly type: "read"; readonly read: SavedDraft<Values> }
  | { readonly type: "handshakeBegan"; readonly requestId: string }
  | { readonly type: "handshakeRead"; readonly requestId: string; readonly read: SavedDraft<Values> };

type EventOf<Values, Type> = Extract<EditEvent<Values>, { readonly type: Type }>;

export function reduceEdits<Values extends object>(edits: Edits<Values>, received: EditEvent<Values>): Edits<Values> {
  const event = awaitedOrRead(edits, received);
  switch (event?.type) {
    case undefined:
      return edits;
    case "edited":
      return edit(edits, event.changes);
    case "submitted":
      return submit(edits, event.requestId);
    case "saved":
      return settle(edits, event);
    case "refused":
      return refuse(edits, event);
    case "read":
      return receive(edits, event.read);
    case "handshakeBegan":
      return beginHandshake(edits, event.requestId);
    case "handshakeRead":
      return finishHandshake(edits, event.read);
  }
}

/** An answer that is not awaited still shows what the server holds, so it is a plain read of its draft, if it has one. */
function awaitedOrRead<Values>(edits: Edits<Values>, event: EditEvent<Values>): EditEvent<Values> | undefined {
  switch (event.type) {
    case "saved":
      return answersSent(edits, event) ? event : { type: "read", read: event.accepted };
    case "refused":
      return answersSent(edits, event) ? event : event.current && { type: "read", read: event.current };
    case "handshakeRead":
      return edits.handshake?.begun?.requestId === event.requestId ? event : { type: "read", read: event.read };
    default:
      return event;
  }
}

function edit<Values>(edits: Edits<Values>, changes: Partial<Values>): Edits<Values> {
  const { generation, values } = edits.mine;
  return { ...edits, mine: { generation: generation + 1, values: { ...values, ...changes } } };
}

function submit<Values>(edits: Edits<Values>, requestId: string): Edits<Values> {
  if (!canSubmit(edits)) {
    return edits;
  }
  const { generation, values } = edits.mine;
  return { ...edits, sent: { requestId, generation, base: edits.original, values: structuredClone(values) } };
}

function settle<Values>(edits: Edits<Values>, { accepted, generation }: EventOf<Values, "saved">): Edits<Values> {
  if (!sameHistory(edits.current, accepted)) {
    return needHandshake(edits, accepted);
  }
  if (edits.handshake) {
    return edits;
  }
  const current = isNewer(accepted, edits.current) ? accepted : edits.current;
  return follow({ ...edits, sent: undefined, settled: generation, original: accepted, current });
}

function refuse<Values>(edits: Edits<Values>, { current, generation }: EventOf<Values, "refused">): Edits<Values> {
  const refused = { ...edits, sent: undefined, refused: generation };
  return current ? receive(refused, current) : refused;
}

function receive<Values>(edits: Edits<Values>, read: SavedDraft<Values>): Edits<Values> {
  const known = sameHistory(edits.current, read);
  const noted = known && !edits.handshake ? edits : needHandshake(edits, read);
  return known && isNewer(read, edits.current) ? follow({ ...noted, current: read }) : noted;
}

function beginHandshake<Values>(edits: Edits<Values>, requestId: string): Edits<Values> {
  if (!edits.handshake) {
    return edits;
  }
  const { seen } = edits.handshake;
  return { ...edits, handshake: { seen, begun: { requestId, after: seen.length } } };
}

function finishHandshake<Values>(edits: Edits<Values>, read: SavedDraft<Values>): Edits<Values> {
  const { handshake } = edits;
  if (handshake && isOutrun(handshake, read)) {
    return { ...edits, handshake: { seen: [...handshake.seen, read] } };
  }
  const met = { ...edits, handshake: undefined };
  // A late answer from before a restore asks for a handshake too, which then finds the history already followed.
  return sameHistory(edits.current, read) ? receive(met, read) : follow({ ...met, sent: undefined, current: read });
}

/** Take the current draft as the original where that loses nothing typed and hides no change under it. */
function follow<Values>(edits: Edits<Values>): Edits<Values> {
  const { current, mine, original } = edits;
  if (!isDirty(edits)) {
    return { ...edits, original: current, mine: { ...mine, values: current.values } };
  }
  return current.draftId === original.draftId ? { ...edits, original: current } : edits;
}

const needHandshake = <Values>(edits: Edits<Values>, read: SavedDraft<Values>): Edits<Values> => ({
  ...edits,
  handshake: { ...edits.handshake, seen: [...(edits.handshake?.seen ?? []), read] },
});

/** Whether another history was seen since the handshake began, or a newer draft of the one that `read` holds. */
const isOutrun = ({ seen, begun }: Handshake<unknown>, read: SavedDraft<unknown>) =>
  seen.some((other, place) => (sameHistory(other, read) ? isNewer(other, read) : begun && place >= begun.after));

const answersSent = <Values>({ sent }: Edits<Values>, { requestId, generation }: Answer) =>
  sent?.requestId === requestId && sent.generation === generation;

const sameHistory = (one: SavedDraft<unknown>, other: SavedDraft<unknown>) =>
  one.installationId === other.installationId && one.restoreEpoch === other.restoreEpoch;

const isNewer = (one: SavedDraft<unknown>, other: SavedDraft<unknown>) =>
  BigInt(one.visibleSeq) > BigInt(other.visibleSeq);
