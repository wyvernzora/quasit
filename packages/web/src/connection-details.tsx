import type { ReactNode } from "react";

import { SecretName } from "./connection-cells.js";
import type { SecretsAnswer } from "./connection-state.js";
import { type ConnectionEntry, connectionKind, connectionUrl } from "./connections.js";
import { Panel, PanelTitle } from "./panel.js";

/** A term of the details and what it stands for. */
function Detail({ term, children }: { readonly term: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-[12.5px] text-muted-foreground">{term}</dt>
      <dd className="m-0">{children}</dd>
    </>
  );
}

interface Props {
  readonly entry: ConnectionEntry;
  readonly secrets: SecretsAnswer | undefined;
  /** The tasks that bind its tools by their short names, once read. */
  readonly bound: readonly string[] | undefined;
}

/** A connection's details: its kind, its URL, the secret it sends and its header, and the tasks that bind its tools. */
export function ConnectionDetails({ entry, secrets, bound }: Props) {
  return (
    <Panel aria-label="Details">
      <PanelTitle>Details</PanelTitle>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        <Detail term="Kind">{connectionKind(entry.driver)}</Detail>
        <Detail term="URL">
          <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{connectionUrl(entry)}</span>
        </Detail>
        <Detail term="Secret">
          <SecretName secret={entry.auth?.secret} secrets={secrets} place="details" none="None" />
        </Detail>
        {entry.auth && <Detail term="Header">{entry.auth.header}</Detail>}
        <Detail term="Bound by">
          {bound === undefined ? "—" : bound.join(", ") || "No published task uses it yet"}
        </Detail>
      </dl>
    </Panel>
  );
}
