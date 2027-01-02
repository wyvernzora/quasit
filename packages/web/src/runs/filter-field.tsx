const field =
  "min-h-[34px] min-w-0 rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid";

interface FieldProps {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly options: readonly (readonly [string, string])[];
  readonly onChange: (value: string) => void;
}

/** A choice. One that is not offered any more, such as a task that is gone, is among its options too. */
export function Field({ label, name, value, options, onChange }: FieldProps) {
  const isOffered = options.some(([option]) => option === value);
  const shown = isOffered ? options : [...options, [value, value] as const];
  return (
    <label className="flex max-w-full items-center gap-[7px] font-semibold">
      {label}
      <select
        name={name}
        className={field}
        value={value}
        onChange={event => {
          onChange(event.target.value);
        }}
      >
        {shown.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
