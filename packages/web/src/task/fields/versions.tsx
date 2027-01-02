interface Props {
  readonly label: string;
  readonly original: string;
  readonly mine: string;
  readonly current: string;
}

/** The three texts of a field that was changed here and elsewhere, side by side, each as it is. */
export function FieldVersions({ label, original, mine, current }: Props) {
  const versions = { Original: original, Mine: mine, Current: current };
  return (
    <section aria-label={`Versions of ${label}`} className="grid grid-cols-1 gap-2.5 @2xl:grid-cols-3">
      <h3 className="col-span-full text-[13px] font-bold text-ink-2">{label}</h3>
      {Object.entries(versions).map(([title, text]) => (
        <figure key={title} className="m-0 flex min-w-0 flex-col gap-1">
          <figcaption className="font-semibold">{title}</figcaption>
          <pre className="m-0 overflow-x-auto font-mono text-[12.5px]">{text}</pre>
        </figure>
      ))}
    </section>
  );
}
