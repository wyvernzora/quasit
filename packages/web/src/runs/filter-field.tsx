const field =
  "min-h-[34px] rounded-md border border-input bg-card px-[9px] py-1 font-normal focus-visible:outline-solid";

interface FieldProps {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly options: readonly (readonly [string, string])[];
  readonly onChange: (value: string) => void;
}

export function Field({ label, name, value, options, onChange }: FieldProps) {
  return (
    <label className="flex items-center gap-[7px] font-semibold">
      {label}
      <select
        name={name}
        className={field}
        value={value}
        onChange={event => {
          onChange(event.target.value);
        }}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
