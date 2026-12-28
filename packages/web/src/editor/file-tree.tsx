import { type Change, changes, create, type Files, type Overlay } from "./overlay.js";

interface Props {
  readonly base: Files;
  readonly overlay: Overlay;
  readonly setOverlay: (update: (overlay: Overlay) => Overlay) => void;
  readonly selected: string | undefined;
  readonly onSelect: (path: string) => void;
}

const directory = (path: string) => path.slice(0, path.lastIndexOf("/"));
const marks: Record<Change, string> = { added: "A", changed: "M", deleted: "D" };

/**
 * The workspace's files as the overlay changes them, grouped by directory, with each change marked, and marked again
 * when the server's file is no longer the one it was made from.
 */
export function FileTree({ base, overlay, setOverlay, selected, onSelect }: Props) {
  const changed = new Map(changes(base, overlay).map(([path, change, conflict]) => [path, { change, conflict }]));
  const paths = [...new Set([...Object.keys(base), ...changed.keys()])].sort();
  const add = () => {
    const path = prompt("Path of the new file, such as tasks/support/triage/task.yaml");
    if (!path) {
      return;
    }
    const text = path.endsWith(".yaml") ? "description: \n" : "\n";
    try {
      setOverlay(current => create(base, current, path, text));
      onSelect(path);
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error));
    }
  };
  const discard = () => {
    if (confirm("Discard every change kept in this browser?")) {
      setOverlay(() => ({}));
    }
  };
  return (
    <section className="files">
      <p className="actions">
        <button onClick={add}>New file</button>
        <button onClick={discard} disabled={changed.size === 0}>
          Discard all
        </button>
      </p>
      <ul>
        {paths.map((path, index) => {
          const { change, conflict } = changed.get(path) ?? {};
          const heading = directory(path) !== directory(paths[index - 1] ?? "") && directory(path);
          return (
            <li key={path}>
              {heading && <div className="directory">{heading}/</div>}
              <button
                className={(path === selected ? "selected " : "") + (change ?? "") + (conflict ? " conflict" : "")}
                onClick={() => {
                  onSelect(path);
                }}
              >
                {path.slice(path.lastIndexOf("/") + 1)} {change && <span className="change">{marks[change]}</span>}
                {conflict && <span className="change">conflict</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
