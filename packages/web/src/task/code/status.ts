import { saveCommandOf } from "../../draft/session.js";
import { isBeingSaved } from "../../draft/task-edits.js";
import { savingText, unansweredText } from "../../draft/words.js";
import { editedText, type TaskView } from "../view.js";

/** How the draft has what is typed. */
export function useStatusText(view: Pick<TaskView, "session" | "mark" | "isLiveRead">) {
  const isSaving = isBeingSaved(view.session.useSnapshot());
  const isUnknown = saveCommandOf(view.session.task.taskId).useSnapshot() === "unknown";
  return isSaving ? (isUnknown ? unansweredText : savingText) : editedText(view);
}
