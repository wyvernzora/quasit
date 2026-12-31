import { control, FormField, invalid } from "../../controls/form.js";

import { linkOptions, type LinkTarget, selectTarget, type TaskLink } from "./link.js";

interface Props {
  /** The field's key, unique on the page. */
  readonly name: string;
  readonly label: string;
  readonly link: TaskLink;
  readonly targets: readonly LinkTarget[];
  readonly onSelect: (link: TaskLink) => void;
}

/** The task that a link leads to. A target that is gone stays chosen, even when another task has its name now. */
export function LinkField({ name, label, link, targets, onSelect }: Props) {
  const { options, error } = linkOptions(link, targets);
  return (
    <FormField name={name} label={label} error={error}>
      <select
        {...invalid(name, error)}
        className={control}
        value={link.targetId}
        onChange={({ target }) => {
          const selected = selectTarget(targets, target.value);
          if (selected) {
            onSelect(selected);
          }
        }}
      >
        {options.map(option => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </FormField>
  );
}
