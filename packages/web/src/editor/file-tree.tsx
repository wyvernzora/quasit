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
    addFile({ base, setOverlay, onSelect });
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
        {paths.map((path, index) =>
          fileItem({ path, previous: paths[index - 1], marked: changed.get(path), selected, onSelect }),
        )}
      </ul>
    </section>
  );
}

/** Asks for the new file's path and adds it, a task's YAML with an empty description, or says why it cannot be. */
function addFile({ base, setOverlay, onSelect }: Pick<Props, "base" | "setOverlay" | "onSelect">) {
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
}

interface Item {
  readonly path: string;
  /** The path listed before it, whose directory decides whether its own is shown. */
  readonly previous: string | undefined;
  readonly marked: { readonly change: Change; readonly conflict: boolean } | undefined;
  readonly selected: string | undefined;
  readonly onSelect: (path: string) => void;
}

function fileItem({ path, previous, marked, selected, onSelect }: Item) {
  const { change, conflict } = marked ?? {};
  const heading = directory(path) !== directory(previous ?? "") && directory(path);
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
}
