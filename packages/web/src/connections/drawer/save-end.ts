import type { Dispatch, SetStateAction } from "react";

import { connectionState } from "../state.js";
import { connectionTools } from "../entries.js";
import { listedText } from "../words.js";
import { connectionHash } from "../../routes/hashes.js";
import { goFrom } from "../../workflow/config/save.js";
import type { ConnectionReads } from "../use-reads.js";

import { completion, settle, type Settled, shownOf } from "./settle.js";
import type { SaveResult } from "./save.js";
import type { ConnectionForm } from "./form.js";

const order = ["name", "url", "secret", "header"] as const;

/** The drawer's state a settled save sets. */
export interface SettledView {
  readonly setBusy: Dispatch<SetStateAction<boolean>>;
  readonly setForm: Dispatch<SetStateAction<ConnectionForm>>;
  readonly setLast: Dispatch<SetStateAction<ReturnType<typeof shownOf> | undefined>>;
  readonly setFocus: Dispatch<SetStateAction<{ key: string; times: number }>>;
}

/** A save as it was started: the form sent, the hash it was started on, and what its end tells or sets. */
export interface SaveEnd {
  readonly form: ConnectionForm;
  readonly from: string;
  readonly mounted: { readonly current: boolean };
  readonly onClose: () => void;
  readonly say: (text: string) => void;
  readonly reads: ConnectionReads;
  readonly view: SettledView;
}

/** What a save's end does: settles the form, closes the drawer, toasts, and opens the list on a connection added. */
export function finishSave(result: SaveResult, end: SaveEnd) {
  const next = settle(end.form, result);
  const done = completion(next, end.mounted.current, end.form.name);
  const { onClose, say } = end;
  if (done.settles) {
    showSettled(next, end.view);
  }
  if (done.closes) {
    onClose();
  }
  if (done.toast !== undefined) {
    say(done.toast);
  }
  if (!("added" in result && result.added)) {
    return;
  }
  goFrom(end.from, connectionHash());
  sayListed(end.reads, say, end.form.name);
}

/** The settled form and its errors, the first of which takes the focus. */
function showSettled(next: Settled, { setBusy, setForm, setLast, setFocus }: SettledView) {
  setBusy(false);
  setForm(next.form);
  setLast(shownOf(next));
  const first = order.find(key => key in next.errors);
  if (first) {
    setFocus(previous => ({ key: first, times: previous.times + 1 }));
  }
}

/** The second toast, once the connection `name`'s tools are listed. */
function sayListed(reads: ConnectionReads, say: (text: string) => void, name: string) {
  void reads.refresh().then(({ settings: read, contracts }) => {
    if (!("data" in contracts)) {
      return;
    }
    const problems = read && "answer" in read ? read.answer.problems : [];
    const state = connectionState(name, problems, contracts.data, false);
    say(listedText(name, state, connectionTools(contracts.data, name).length));
  });
}
