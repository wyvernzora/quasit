import { formatDuration } from "./row-text.js";
import type { Call, TokenUsage } from "./trace.js";
import { requestNotes, subtreeUsage, usageRows } from "./usage.js";

const count = (value: number | undefined) => (value === undefined ? "unknown" : value.toLocaleString());
const partial = (usage: TokenUsage | undefined) =>
  usage === undefined ? "none reported" : usage.complete ? "" : "incomplete";

/** When a call ran and for how long, the tokens it and its subtree reported, and what is known of its model requests. */
export function UsageView({ call, incompleteTail }: { call: Call; incompleteTail: boolean }) {
  const own = call.usage;
  const subtree = subtreeUsage(call, incompleteTail);
  const rows = usageRows(own, subtree);
  const { replies, provider } = requestNotes(call);
  const end = { running: "still running", unfinished: "never finished" } as Record<string, string | undefined>;
  return (
    <div className="usage">
      <p>
        Started {new Date(call.startedAt).toLocaleString()}
        {call.queuedAt !== undefined && `, after waiting ${formatDuration(call.startedAt - call.queuedAt)} for a slot`}
        {". "}
        {call.durationMs === undefined ? end[call.status] : `Took ${formatDuration(call.durationMs)}.`}
      </p>
      {rows.length === 0 ? (
        <p className="state absent">No token usage reported by this call or any call below it.</p>
      ) : (
        <table className="tokens">
          <thead>
            <tr>
              <th>Tokens</th>
              <th>This call {partial(own) && <span className="note">({partial(own)})</span>}</th>
              <th>With the calls below {partial(subtree) && <span className="note">({partial(subtree)})</span>}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, mine, all]) => (
              <tr key={key}>
                <td>{key}</td>
                <td className={mine === undefined ? "state absent" : ""}>{count(mine)}</td>
                <td className={all === undefined ? "state absent" : ""}>{count(all)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {call.driver === "inference" && (
        <p>
          Model requests: not recorded by the trace.{" "}
          {call.messages.length > 0 && `The conversation holds ${String(replies)} model replies. `}
          {provider > 0 && `The provider was retried ${String(provider)} times.`}
        </p>
      )}
      {call.retries.length > 0 && <p>Retries, in order: {call.retries.join(", ")}</p>}
    </div>
  );
}
