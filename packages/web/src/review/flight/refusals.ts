import { type ApiError, describe } from "../../api/client.js";
import { counted } from "../../draft/words.js";
import { refusedText } from "../../workflows/actions.js";
import { type CheckFound, errorCount } from "../check-words.js";

import type { Refusal } from "./store.js";

/** What a refusal says, before the version and the commit it stands over are known. */
export type RefusalWords = Omit<Refusal, "version" | "commit" | "title">;

const isCheck = (value: unknown): value is CheckFound =>
  typeof value === "object" && value !== null && "diagnostics" in value && Array.isArray(value.diagnostics);

const refusedToPublish = (why: string) => "The server refused to publish: " + why;

const staleText = (files: readonly string[]) =>
  refusedToPublish(
    files.join(", ") +
      " changed in Published after this draft was started, so publishing would replace Published’s text with the " +
      "draft’s. Rebase to accept that, or edit the files first.",
  );

/** A check refuses for its notes too, so one without errors is not said to have found any. */
function checkText(check: CheckFound) {
  const errors = errorCount(check);
  return refusedToPublish(
    errors === 0
      ? "the check did not pass. Fix what it found and publish again."
      : "the check found " +
          counted(errors, "error") +
          ". Fix " +
          (errors === 1 ? "it" : "them") +
          " and publish again.",
  );
}

/** What is said of a refused publish that the draft or the deployed commit has left behind. */
export const draftMoved: RefusalWords = {
  text:
    "The draft or Published changed since it was shown here, and the draft was read again. Publish again if it " +
    "is still what you want.",
};

const byCode: ReadonlyMap<string, string> = new Map([
  ["conflict", draftMoved.text],
  ["workspace_busy", "The server is publishing or pulling right now. Try again in a moment."],
  ["behind", refusedToPublish("its branch has commits it has not deployed yet. Pull them, then publish again.")],
]);

/** The files that a stale publish differs in from the deployed commit, none for any other refusal. */
const stalePaths = ({ code, details }: ApiError): readonly string[] | undefined =>
  code === "stale" && Array.isArray(details.paths) ? details.paths.map(String) : undefined;

/** Why a publish was refused, its files labelled by `labelOf`; an answer not known here in the console's words. */
export function publishRefusal(error: ApiError, labelOf: (path: string) => string): RefusalWords {
  const { code, message, details } = error;
  const paths = stalePaths(error);
  if (paths !== undefined) {
    return { text: staleText(paths.map(labelOf)), rebase: true };
  }
  if (code === "rejected" && isCheck(details.check)) {
    return { text: checkText(details.check), check: details.check };
  }
  if ((code === "rejected" || code === "invalid") && message !== code) {
    return { text: refusedToPublish(message) };
  }
  return { text: byCode.get(code) ?? refusedText(describe(error)) };
}

/** What is said of a refused rebase that the draft or the deployed commit has left behind. */
export const rebaseMoved: RefusalWords = {
  text:
    "The draft or Published changed since it was shown here, and the draft was read again. Rebase again if it " +
    "is still what you want.",
  rebase: true,
};

/** What is said of a rebase without an answer. */
export const rebaseUnconfirmed: RefusalWords = {
  text: "The server did not confirm the rebase. The draft was read again.",
};

/** Why a rebase did not go through and can be tried again as the draft and Published are now, by the answer's code. */
const rebaseByCode: ReadonlyMap<string, string> = new Map([
  ["conflict", rebaseMoved.text],
  ["stale", "Published changed again. Rebase again if it is still what you want."],
  ["workspace_busy", "The server is publishing or pulling right now. Try again in a moment."],
]);

/** Why a rebase was refused; an answer not known here in the console's words. */
export function rebaseRefusal(error: ApiError): RefusalWords {
  const text = rebaseByCode.get(error.code);
  return text === undefined ? { text: refusedText(describe(error)) } : { text, rebase: true };
}
