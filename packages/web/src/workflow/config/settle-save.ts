import { workflowHash } from "../../routes/hashes.js";
import type { Workflow } from "../../settings/document.js";
import type { useSay } from "../../controls/toast.js";
import { rereadText } from "../../workflows/actions.js";

import { createdText, savedText } from "./drafts.js";
import type { WorkflowForm } from "./form.js";
import { goFrom, type SaveResult } from "./save.js";

const clock = { hour: "2-digit", minute: "2-digit" } as const;

/** What a refused write said the second time the settings changed under it. */
const againText = "The settings changed again while this was saved. Save again.";

/** What a settled save sets and tells, and of which save: retried or not, sent from which page. */
interface Settle {
  readonly setErrors: (errors: Readonly<Record<string, string>>) => void;
  readonly setRefused: (refused: string | undefined) => void;
  readonly setSaved: (saved: string | undefined) => void;
  readonly setConflict: (conflict: "changed" | "gone" | undefined) => void;
  readonly setWaiting: (version: number | undefined) => void;
  readonly setFocus: (update: (previous: { key: string; times: number }) => { key: string; times: number }) => void;
  readonly retried: boolean;
  readonly sent: string;
  readonly say: ReturnType<typeof useSay>;
  readonly onSaved: (form: WorkflowForm) => void;
  readonly form: WorkflowForm;
  readonly base: Workflow | undefined;
  readonly keys: readonly string[];
}

/** Shows what came of a save, focuses the first field it refused, and settles a stored or unanswered write. */
export function settleSave(result: SaveResult, settle: Settle) {
  showResult(result, settle);
  settleUnanswered(result, settle);
  const { keys, setFocus } = settle;
  const first = keys.find(key => "errors" in result && key in result.errors);
  if (first) {
    setFocus(previous => ({ key: first, times: previous.times + 1 }));
  }
  settleSaved(result, settle);
}

function showResult(result: SaveResult, { setRefused, setErrors, setConflict, setWaiting, retried }: Settle) {
  setRefused("refused" in result ? result.refused : undefined);
  setErrors("errors" in result ? result.errors : {});
  setConflict("conflict" in result ? result.conflict : undefined);
  if ("reread" in result) {
    if (retried) {
      setRefused(againText);
    } else {
      setWaiting(result.reread);
    }
  }
}

function settleUnanswered(result: SaveResult, { say, onSaved, form, base, sent }: Settle) {
  if (!("unanswered" in result)) {
    return;
  }
  say(rereadText, "info");
  if (result.unanswered) {
    onSaved(form);
  }
  if (result.unanswered && !base) {
    goFrom(sent, workflowHash(result.unanswered.id, "config"));
  }
}

function settleSaved(result: SaveResult, { setSaved, onSaved, form, base, sent, say }: Settle) {
  if (!("saved" in result)) {
    setSaved(undefined);
    return;
  }
  setSaved("Saved at " + new Date().toLocaleTimeString("en-GB", clock) + ". Applied at once.");
  onSaved(form);
  if (base) {
    say(savedText(result.saved));
  } else {
    goFrom(sent, workflowHash(result.id, "config"));
    say(createdText(result.saved.name));
  }
}
