import { folderHash } from "../routes/hashes.js";
import type { Workflow } from "../settings/document.js";
import { IconTile, SetTile, TreeRow } from "../tasks/sets-panel.js";

import { folderTree } from "./folders.js";

interface Props {
  readonly workflows: readonly Workflow[];
  /** The folder the list is narrowed to, "" for unsorted, `undefined` for all. */
  readonly current: string | undefined;
}

/**
 * The folders the workflows are filed in, as a tree under all workflows, each a link that narrows the list to it. A
 * folder's tile takes the colour of its top folder's name, as a task set's does.
 */
export function FolderPanel({ workflows, current }: Props) {
  return (
    <nav aria-label="Folders" className="flex min-w-0 flex-col gap-0.5 rounded-lg border bg-card px-2 py-2.5">
      <h2 className="px-2 pb-1 text-[14px] font-bold">Folders</h2>
      <TreeRow
        href={folderHash()}
        current={current === undefined}
        depth={0}
        label={"All workflows, " + String(workflows.length)}
        tile={<IconTile icon="wf" />}
        text="All workflows"
        count={workflows.length}
      />
      {folderTree(workflows).map(({ folder, leaf, depth, count }) => (
        <TreeRow
          key={folder}
          href={folderHash(folder)}
          current={current === folder}
          depth={depth}
          label={"Folder " + (folder || leaf) + ", " + String(count)}
          tile={<SetTile set={folder || leaf} />}
          text={leaf}
          count={count}
        />
      ))}
    </nav>
  );
}
