import { ConnectionTile, IconTile, SetTile, SetButton } from "../../tasks/sets-panel.js";

import type { Offered } from "./offered.js";
import { countedSets, type PickerSet } from "./sets.js";

/** The tile of a set of the picker. */
export function PickerTile({ set: { origin, name } }: { readonly set: PickerSet }) {
  if ("set" in origin) {
    return <SetTile name={name} />;
  }
  return "connection" in origin ? <ConnectionTile name={origin.connection} /> : <IconTile icon="cube" />;
}

interface Props {
  readonly offered: readonly Offered[];
  readonly sets: readonly PickerSet[];
  readonly query: string;
  /** The key of the set chosen, none for everything. */
  readonly chosen: string | undefined;
  readonly onChoose: (set: string | undefined) => void;
}

/** The sets beside the cards, each a button that narrows them to it, with how many the filter leaves in it. */
export function SetList({ offered, sets, query, chosen, onChoose }: Props) {
  const { all, counts } = countedSets(offered, sets, query);
  return (
    <nav aria-label="Sets" className="flex flex-col gap-0.5 overflow-y-auto border-r border-hairline pr-2">
      <SetButton
        current={chosen === undefined}
        tile={<IconTile icon="task" />}
        text="All tools"
        count={all}
        onClick={() => {
          onChoose(undefined);
        }}
      />
      {counts.map(({ set, count }) => (
        <SetButton
          key={set.key}
          current={chosen === set.key}
          tile={<PickerTile set={set} />}
          text={set.name}
          count={count}
          onClick={() => {
            onChoose(set.key);
          }}
        />
      ))}
    </nav>
  );
}
