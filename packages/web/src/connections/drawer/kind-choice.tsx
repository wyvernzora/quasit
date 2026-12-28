import type { ConnectionForm } from "./form.js";

/** The Kind radios: an MCP server or an HTTP API. */
export function kindChoice(form: ConnectionForm, onForm: (form: ConnectionForm) => void) {
  return (
    <fieldset className="m-0 flex gap-4 border-0 p-0">
      <legend className="mb-1.5 px-0.5 font-semibold">Kind</legend>
      {(["mcp", "http"] as const).map(kind => (
        <label key={kind} className="flex items-center gap-1.5">
          <input
            type="radio"
            name="kind"
            checked={form.kind === kind}
            onChange={() => {
              onForm({ ...form, kind });
            }}
          />
          {kind === "mcp" ? "MCP" : "HTTP"}
        </label>
      ))}
    </fieldset>
  );
}
