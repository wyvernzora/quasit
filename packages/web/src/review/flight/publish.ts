import * as api from "@quasit/api";

import { ApiError, via } from "../../api/client.js";
import type { ToastKind } from "../../controls/toast.js";
import type { DraftRead } from "../../draft/server.js";
import { draftState } from "../../draft/store.js";
import { followCommit, publishedState } from "../../version/published.js";

import { commitNow, draftNow, known, pressed } from "./reads.js";
import { draftMoved, publishRefusal } from "./refusals.js";
import { settle, settleRefused } from "./settle.js";
import { enter, flightState } from "./store.js";
import { lostWithDraft, publishedText } from "./words.js";

/** What the screen shows as Publish now is pressed, which the request and all that is said of it are about. */
export interface Shown {
  readonly message: string;
  /** How many files the draft changes, and the workflows a publish reaches. */
  readonly files: number;
  readonly workflows: readonly string[];
  readonly labelOf: (path: string) => string;
  readonly say: (text: string, kind: ToastKind) => void;
}

/** A publish: what was shown, and the draft's version and the commit the page showed at the click. */
interface Flight extends Shown {
  readonly version: number;
  readonly commit: string | undefined;
}

/** An answer below 500, which says that this request did nothing; any other failure leaves open whether it did. */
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
  const flight = { ...shown, version: draftState().version, commit: publishedState().answer?.commit };
  const { version, message } = flight;
  enter({ dialog: { kind: "publishing" } });
  await api.publishDraft({ version, message }, { via }).then(
    async ({ commit }) => {
      await draftNow(known.published(commit));
      await published(flight, commit);
    },
    (error: unknown) => (refused(error) ? refuse(error, flight) : judge(flight)),
  );
}

/** It was published as `commit`, and the draft read since: show the deployed commit, then let the page go. */
async function published({ files, workflows, say }: Flight, commit: string) {
  const deployed = await commitNow(known.published(commit), () => followCommit(commit));
  settle({ focus: "title" });
  say(publishedText(commit, files, workflows, deployed.commit === commit), "draft");
}

/**
 * This request published nothing, which does not say that none did: a browser sends a request again whose connection
 * dropped, and the answer is then the second one's. So a draft whose version the server records as published was
 * published; any other is shown why not, over Published as it is now when the draft is behind it.
 */
async function refuse(error: ApiError, flight: Flight) {
  const { labelOf, version } = flight;
  const commit = error.code === "stale" ? (await commitNow(known.publishRefused)).commit : flight.commit;
  const draft = await draftNow(known.publishRefused);
  if (draft !== "off" && draft.published?.version === version) {
    await published(flight, draft.published.commit);
    return;
  }
  const words = publishRefusal(error, labelOf);
  settleRefused({ draft, version, commit, title: "Publish refused", words, moved: draftMoved });
}

/**
 * A publish without an answer, judged by the draft alone: it was published once the server records a publish of its
 * version, and not so far while the draft is still at it, which can be judged again. A draft that has moved on tells
 * neither, and a server that keeps no draft any more has none to judge by.
 */
async function judge(flight: Flight) {
  for (;;) {
    const draft = await draftNow(known.publishLost);
    if (draft === "off") {
      settle({});
      flight.say(lostWithDraft, "draft");
      return;
    }
    const verdict = judged(draft, flight.version);
    if (typeof verdict === "object") {
      await published(flight, verdict.commit);
      return;
    }
    const button = await pressed(press =>
      verdict === "moved"
        ? { kind: verdict, close: press("close") }
        : { kind: verdict, reading: false, again: press("again"), close: press("close") },
    );
    if (button === "close") {
      settle({ focus: "title" });
      return;
    }
  }
}

/** What the draft as read tells of a publish of `version` that got no answer. */
function judged(draft: DraftRead, version: number) {
  if (draft.published?.version === version) {
    return draft.published;
  }
  return draft.version === version ? "unconfirmed" : "moved";
}
