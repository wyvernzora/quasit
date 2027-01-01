import type { ReactNode } from "react";

import type { LiveSettings } from "@quasit/api/internal";

import { SecretName } from "../cells.js";
import { connectionKind, type LiveConnection } from "../entries.js";
import { Panel, PanelTitle } from "../../controls/panel.js";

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
  readonly connection: LiveConnection;
  readonly now: LiveSettings;
  /** The tasks that bind its tools by their short names, once read. */
  readonly bound: readonly string[] | undefined;
}

/** A connection's details: its kind, its URL, the secret it sends with its header and its account, and the tasks that bind its tools. */
export function ConnectionDetails({ connection, now, bound }: Props) {
  const { driver, address, auth } = connection;
  return (
    <Panel aria-label="Details">
      <PanelTitle>Details</PanelTitle>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        <Detail term="Kind">{connectionKind(driver)}</Detail>
        <Detail term="URL">
          <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{address}</span>
        </Detail>
        <Detail term="Secret">
          <SecretName connection={connection} now={now} none="None" />
        </Detail>
        {auth && <Detail term="Header">{auth.header}</Detail>}
        {auth && <Detail term="Account">{auth.account ?? "Not known"}</Detail>}
        <Detail term="Bound by">
          {bound === undefined ? "—" : bound.join(", ") || "No published task uses it yet"}
        </Detail>
      </dl>
    </Panel>
  );
}
