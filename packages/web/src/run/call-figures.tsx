import type { TokenUsage } from "@quasit/api";

import { Part } from "../code/blocks.js";
import { timingText } from "../trace/timing.js";
import type { Call } from "../trace/call-tree.js";

import { tokenRows, tokensTitle } from "./call-code.js";

export function timingPart(call: Call, root: Call) {
  return (
    <Part title="Timing">
      <span>{timingText(call, root, Date.now())}</span>
      {call.retries.map((reason, index) => (
        <span key={index} className="text-[12.5px] text-muted-foreground">
          Asked the model again: {reason}
        </span>
      ))}
    </Part>
  );
}

export function tokensPart(usage: TokenUsage) {
  return (
    <Part title={tokensTitle(usage)}>
      <table className="max-w-[360px] border-separate border-spacing-0 overflow-clip rounded-lg border bg-card">
        <tbody>
          {tokenRows(usage).map(([label, value]) => (
            <tr key={label} className="[&:last-child>*]:border-b-0">
              <th scope="row" className="border-b border-hairline px-2.5 py-1 text-left font-medium">
                {label}
              </th>
              <td className="border-b border-hairline px-2.5 py-1 text-right font-mono text-[12.5px]">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Part>
  );
}
