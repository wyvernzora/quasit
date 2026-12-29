import { ApiError, post } from "../../api/client.js";
import type { ToastKind } from "../../controls/toast.js";
import { draftState, loadDraft } from "../../draft/store.js";
import { followCommit, readPublished } from "../../version/published.js";

import { publishRefusal, type RefusalWords, stalePaths } from "./refusals.js";
import { enter, flightState } from "./store.js";
import { publishedText } from "./words.js";

/** What the screen shows as Publish now is pressed, which the request and all that is said of it are about. */
export interface Shown {
  readonly message: string;
  /** How many files the draft changes, and the workflows a publish reaches. */
  readonly files: number;
  readonly workflows: readonly string[];
  readonly labelOf: (path: string) => string;
  readonly say: (text: string, kind: ToastKind) => void;
}

/** A publish: what was shown, and the draft's version at the click. */
interface Flight extends Shown {
  readonly version: number;
}

/** An answer below 500, which says that nothing was done; any other failure leaves open whether it was. */
export const refused = (error: unknown): error is ApiError => error instanceof ApiError && error.status < 500;

/** Whether a request on the draft as it stands may start: nothing of it is unsent or failed, and none is in flight. */
export function mayStart() {
  const { status, saving, failure } = draftState();
  return status === "read" && !saving && failure === undefined && flightState().dialog === undefined;
}

/** Publish the draft at the version it has now. The dialog opens before anything is awaited and holds the page still. */
export async function publish(shown: Shown) {
  if (!mayStart()) {
    return;
  }
  const flight = { ...shown, version: draftState().version };
  enter({ dialog: { kind: "publishing" } });
  try {
    const { version, message } = flight;
    const { commit } = await post<{ readonly commit: string }>("/draft/publish", { version, message });
    await published(flight, commit);
  } catch (error) {
    await (refused(error) ? refuse(error, flight) : judge(flight));
  }
}

/** It was published as `commit`: show the draft and Published as they are now, then let the page go. */
async function published({ files, workflows, say }: Flight, commit: string) {
  await loadDraft();
  await followCommit(commit);
  enter({ focus: "title" });
  say(publishedText(commit, files, workflows), "draft");
}

/** Nothing was published: show why, over Published as it is now when the draft is behind it. */
async function refuse(error: ApiError, { labelOf }: Flight) {
  if (stalePaths(error) !== undefined) {
    await readPublished();
  }
  await showRefusal(publishRefusal(error, labelOf));
}

/**
 * Read the draft again and show `words` over the version it has then; nothing for a server that keeps no draft any
 * more, whose page shows the runs.
 */
export async function showRefusal(words: RefusalWords) {
  const read = await loadDraft();
  enter(read === "off" ? {} : { refusal: { ...words, version: draftState().version }, focus: "refusal" });
}

/**
 * A publish without an answer, judged by the draft alone: it was published once the server records a publish of its
 * version. Until then the dialog stays, offering to judge again.
 */
async function judge(flight: Flight): Promise<void> {
  const read = await loadDraft();
  const known = read !== undefined && (read === "off" || !("error" in read));
  if (known && read !== "off" && read.published?.version === flight.version) {
    await published(flight, read.published.commit);
    return;
  }
  const kind = known ? "unconfirmed" : "unknown";
  const again = () => {
    if (flightState().dialog === open) {
      enter({ dialog: { ...open, reading: true } });
      void judge(flight);
    }
  };
  const open = { kind, reading: false, again } as const;
  enter({ dialog: open });
}

/** Close the dialog of a publish the server did not confirm, unless the draft is being read for it. */
export function closeUnconfirmed() {
  const { dialog } = flightState();
  if (dialog?.kind === "unconfirmed" && !dialog.reading) {
    enter({ focus: "title" });
  }
}
