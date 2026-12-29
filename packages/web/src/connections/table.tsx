import type { Connection } from "@quasit/api";

import { TableHeader } from "../components/ui/table.js";
import { cn } from "../components/ui/utils.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../controls/data-table.js";
import { connectionHash } from "../routes/hashes.js";
import { TextLink } from "../controls/text-link.js";

import type { ConnectionState, SecretsAnswer } from "./state.js";
import { SecretName, StateMark } from "./cells.js";
import { connectionKind, connectionUrl } from "./entries.js";

/** A row of the table: a connection of the document with its state, its tools in words and the tasks that bind it. */
export interface ConnectionRow {
  readonly name: string;
  readonly entry: Connection;
  readonly state: ConnectionState;
  readonly tools: string;
  readonly bound: readonly string[] | undefined;
}

const columns = [
  ["Connection", "w-[17%]"],
  ["Kind", "w-[8%]"],
  ["URL", "w-[24%]"],
  ["Secret", "w-[18%]"],
  ["State", "w-[13%]"],
  ["Tools", "w-[7%]"],
  ["Bound by", "w-[13%]"],
] as const;

/**
 * One row per connection, as the design's list tables them: its name linking to its page, its kind, its URL, the
 * secret it sends and whether the server holds it, whether it works, how many tools it lists and the tasks that bind
 * them. A broken connection's row is tinted.
 */
export function ConnectionsTable({
  rows,
  secrets,
}: {
  readonly rows: readonly ConnectionRow[];
  readonly secrets: SecretsAnswer | undefined;
}) {
  return (
    <DataTable>
      <TableHeader>
        <DataRow>
          {columns.map(([title, width]) => (
            <HeadCell key={title} className={width}>
              {title}
            </HeadCell>
          ))}
        </DataRow>
      </TableHeader>
      <DataBody>
        {rows.map(({ name, entry, state, tools, bound }) => (
          <DataRow key={name} className={cn(state.state === "broken" && "[&>td]:bg-row-bad")}>
            <Cell>
              <TextLink href={connectionHash(name)}>{name}</TextLink>
            </Cell>
            <Cell>{connectionKind(entry.driver)}</Cell>
            <Cell className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{connectionUrl(entry)}</Cell>
            <Cell>
              <SecretName secret={entry.auth?.secret} secrets={secrets} place="list" none="—" />
            </Cell>
            <Cell>
              <StateMark state={state} />
            </Cell>
            <Cell>{tools}</Cell>
            <Cell>{bound === undefined ? "—" : bound.join(", ") || "Nothing yet"}</Cell>
          </DataRow>
        ))}
      </DataBody>
    </DataTable>
  );
}
