import type { RunFilters } from "./run-list.js";

interface Props {
  readonly filters: RunFilters;
  readonly onChange: (change: Partial<RunFilters>) => void;
}

const statuses = ["", "running", "succeeded", "failed", "cancelled", "interrupted"];

/**
 * The run list's filters: a task's exact name, a status, test runs, other runs or both, and, once a workflow's runs were
 * asked for, that workflow with a way to clear it.
 */
export function RunFilterFields({ filters, onChange }: Props) {
  return (
    <div className="filters">
      <label>
        Task{" "}
        <input
          value={filters.task}
          placeholder="exact name"
          onChange={event => {
            onChange({ task: event.target.value });
          }}
        />
      </label>
      <label>
        Status{" "}
        <select
          value={filters.status}
          onChange={event => {
            onChange({ status: event.target.value });
          }}
        >
          {statuses.map(status => (
            <option key={status} value={status}>
              {status || "any"}
            </option>
          ))}
        </select>
      </label>
      <label>
        Runs{" "}
        <select
          value={filters.test}
          onChange={event => {
            onChange({ test: event.target.value as RunFilters["test"] });
          }}
        >
          <option value="all">all</option>
          <option value="test">test runs</option>
          <option value="other">not test runs</option>
        </select>
      </label>
      {filters.workflow && (
        <span>
          Workflow <code>{filters.workflow}</code>{" "}
          <button
            className="link"
            onClick={() => {
              onChange({ workflow: "" });
            }}
          >
            Clear
          </button>
        </span>
      )}
    </div>
  );
}
