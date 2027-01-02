import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { useMounted } from "../../reads/use-mounted.js";
import { connectionHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { settings } from "../../saved/settings.js";
import { sameJson } from "../../automation/config/conflict.js";
import { goFrom } from "../../automation/config/save.js";
import { changeEntry, type EntryChanged, useIsChanging } from "../../automations/change/entry.js";
import { faultsOf, placed } from "../../automations/change/faults.js";
import { NotKnown } from "../../automations/change/not-known.js";
import { connectionUser, sharersOf } from "../drawer/shared/secret.js";
import type { LiveConnection } from "../entries.js";
import { boundBy } from "../rows.js";
import { boundText, deletedText, notDeletedText } from "../words.js";

import { DeleteQuestion, Refused, TasksUnread } from "./delete-banners.js";

const deleteAction = (connectionId: string) => "delete/" + connectionId;

/** Delete a connection as it was shown, and in the same request its secret, unless something else sends that too. */
export const deleteConnection = (shown: LiveConnection) =>
  changeEntry(deleteAction(shown.connectionId), now => {
    const { connectionId, auth } = shown;
    const stored = now.connections.find(one => one.connectionId === connectionId);
    if (!sameJson(stored, shown)) {
      return undefined;
    }
    const secret = auth && now.secrets.includes(auth.secret) ? auth.secret : undefined;
    const isAlone = secret !== undefined && sharersOf(now, connectionUser(shown)).length === 0;
    const removal = { op: "removeConnection" as const, connectionId };
    return {
      intent: "configure",
      changes: isAlone ? [removal, { op: "deleteSecret", name: secret }] : [removal],
    };
  });

/** What the banner shows: the question about a connection as it was then, or why it was not deleted. */
type Shown = { readonly asked: LiveConnection; readonly isChanged?: true } | { readonly refused: string };

/** What the page goes on with after a deletion that was not made. */
function notDeleted(settled: Exclude<EntryChanged, { state: "completed" }>, { connectionId }: LiveConnection): Shown {
  if (settled.state === "refused") {
    return { refused: placed(faultsOf(settled.error), () => undefined).refused ?? "" };
  }
  const stored = settings.snapshot().value?.connections.find(one => one.connectionId === connectionId);
  return stored ? { asked: stored, isChanged: true } : { refused: "It is not there any more." };
}

/**
 * Deleting a connection from its page: refused, with nothing sent, while a task calls one of its tools, and not
 * offered until the tasks are read; else asked first, then sent, opening the list with a toast. The server's own
 * refusal takes the banner's place, or is a toast once the page is left. One that changed since is asked about again.
 */
export function useConnectionDelete(connection: LiveConnection) {
  const say = useSay();
  const mounted = useMounted();
  const [shown, setShown] = useState<Shown>();
  const confirm = (asked: LiveConnection) => {
    const from = location.hash;
    void deleteConnection(asked).then(settled => {
      if (settled?.state === "completed") {
        goFrom(from, connectionHash());
        say(deletedText(asked.name));
      } else if (settled) {
        const next = notDeleted(settled, asked);
        setShown(next);
        if (!mounted.current) {
          say(notDeletedText(asked.name, "refused" in next ? next.refused : "It changed on the server."), "info");
        }
      }
    });
  };
  const banner = (
    <>
      <NotKnown action={deleteAction(connection.connectionId)} what={connection.name + " was deleted"} />
      {shown !== undefined && (
        <DeleteBanner
          {...{ shown, connection, confirm }}
          onKeep={() => {
            setShown(undefined);
          }}
        />
      )}
    </>
  );
  const ask = () => {
    setShown({ asked: connection });
  };
  return { ask, banner };
}

/** What the delete banner shows once Delete was pressed, and what its buttons do. */
interface BannerProps {
  readonly shown: Shown;
  readonly connection: LiveConnection;
  readonly confirm: (asked: LiveConnection) => void;
  readonly onKeep: () => void;
}

/** The server's refusal, the tasks not read yet, the tasks that call its tools, or the question. */
function DeleteBanner({ shown, connection: { connectionId, name }, confirm, onKeep }: BannerProps) {
  const { value, error } = live.useSnapshot();
  const busy = useIsChanging(deleteAction(connectionId));
  if ("refused" in shown) {
    return <Refused text={shown.refused} />;
  }
  if (!value) {
    return <TasksUnread failed={error !== undefined} onRetry={() => void live.refresh()} />;
  }
  const users = boundBy(value.tasks, connectionId);
  if (users.length > 0) {
    return <Refused text={boundText(name, users)} />;
  }
  const onConfirm = () => {
    confirm(shown.asked);
  };
  return <DeleteQuestion key={String(shown.isChanged)} {...{ busy, isChanged: shown.isChanged, onConfirm, onKeep }} />;
}
