import { type ApiError, describe } from "../../api/client.js";
import { counted } from "../../draft/words.js";
import { refusedText } from "../../workflows/actions.js";
import { type CheckFound, errorCount } from "../check-words.js";

import type { Refusal } from "./store.js";

/** What a refusal says, before the version it stands over is known. */
export type RefusalWords = Omit<Refusal, "version">;

const isCheck = (value: unknown): value is CheckFound =>
  typeof value === "object" && value !== null && "diagnostics" in value && Array.isArray(value.diagnostics);

const refusedToPublish = (why: string) => "The server refused to publish: " + why;

const staleText = (files: readonly string[]) =>
  refusedToPublish(
    files.join(", ") +
      " changed in Published after this draft was started. The differences shown here are against that newer version, " +
      "so publishing would replace it with the draft’s text. Rebase to accept that, or edit the files first.",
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

const byCode: ReadonlyMap<string, string> = new Map([
  [
    "conflict",
    "The draft changed since it was shown here. It was read again. Publish again if it is still what you want.",
  ],
  ["workspace_busy", "The server is publishing or pulling right now. Nothing was published. Try again in a moment."],
  ["behind", refusedToPublish("its branch has commits it has not deployed yet. Pull them, then publish again.")],
]);

/** The files that a stale publish differs in from the deployed commit, none for any other refusal. */
export const stalePaths = ({ code, details }: ApiError): readonly string[] | undefined =>
  code === "stale" && Array.isArray(details.paths) ? details.paths.map(String) : undefined;

/** Why a publish was refused, its files labelled by `labelOf`; an answer not known here in the console's words. */
export function publishRefusal(error: ApiError, labelOf: (path: string) => string): RefusalWords {
  const { code, message, details } = error;
  const paths = stalePaths(error);
  if (paths !== undefined) {
    return { text: staleText(paths.map(labelOf)) };
  }
  if (code === "rejected" && isCheck(details.check)) {
    return { text: checkText(details.check), check: details.check };
  }
  if ((code === "rejected" || code === "invalid") && message !== code) {
    return { text: refusedToPublish(message) };
  }
  return { text: byCode.get(code) ?? refusedText(describe(error)) };
}
