import { useEffect, useState } from "react";

import { fieldId } from "../../controls/field-id.js";
import { useMounted } from "../../reads/use-mounted.js";
import { commandOf } from "../../saved/command.js";

import type { SaveEnd } from "./save-end.js";

let openings = 0;

function nextOpening() {
  openings += 1;
  return String(openings);
}

/** The command of a form of an entry, such as the one that deletes it. */
export const formAction = (kind: string, entryId: string) => kind + "/" + entryId;

/** Once its form is left nobody can ask again. */
function giveUpUnknown(action: string) {
  const command = commandOf(action);
  if (command.state() === "unknown") {
    command.giveUp();
  }
}

/**
 * The command of a form, of this entry or else of this opening alone. It is given up once the form is left and nobody
 * knows what came of it.
 */
export function useFormCommand(kind: string, entryId?: string) {
  const [action] = useState(() => formAction(kind, entryId ?? nextOpening()));
  const mounted = useMounted();
  useEffect(
    () => () => {
      giveUpUnknown(action);
    },
    [],
  );
  const send = async <End>(change: () => Promise<End>) => {
    const stop = commandOf(action).subscribe(() => {
      if (!mounted.current) {
        giveUpUnknown(action);
      }
    });
    const end = await change();
    stop();
    return end;
  };
  return { action, mounted, send };
}

/** Gives the focus to the first field that an attempt to save found at fault, of `keys` in the order they are drawn. */
export function useFaultFocus(end: SaveEnd<unknown>, keys: readonly string[]) {
  useEffect(() => {
    const faulty = keys.find(key => key in end.errors);
    document.getElementById(fieldId(faulty ?? ""))?.focus();
  }, [end]);
}
