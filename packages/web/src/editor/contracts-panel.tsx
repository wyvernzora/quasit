import { useState } from "react";

import { get, type Tool } from "../api/client.js";
import { pretty, usePoll } from "../reads/hooks.js";

/** Everything a task can call, from `GET /contracts`: name, kind and description, and the schemas of the one opened. */
export function ContractsPanel() {
  const contracts = usePoll(() => get<{ tools: Tool[]; unreachable: string[] }>("/contracts"), 0, false, "contracts");
  const [opened, setOpened] = useState<string>();
  return (
    <section className="contracts">
      <h3>
        What can be called <button onClick={contracts.reload}>Refresh</button>
      </h3>
      {contracts.error && <p className="error">{contracts.error}</p>}
      {contracts.data && contracts.data.unreachable.length > 0 && (
        <p className="note">Unreachable: {contracts.data.unreachable.join(", ")}</p>
      )}
      <ul>
        {contracts.data?.tools.map(tool => (
          <li key={tool.name}>
            <button
              onClick={() => {
                setOpened(opened === tool.name ? undefined : tool.name);
              }}
            >
              {tool.name}
            </button>{" "}
            <span className="driver">{tool.kind}</span> {tool.description}
            {opened === tool.name && <pre>{pretty({ input: tool.input, output: tool.output })}</pre>}
          </li>
        ))}
      </ul>
    </section>
  );
}
