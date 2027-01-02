/** The arrow from one column to the next, with what flows along it written above and below when there is any. */
export function Arrow({ above, below }: { readonly above?: string; readonly below?: string }) {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col items-stretch justify-center gap-1 self-center px-2 @max-2xl:items-center @2xl:row-start-2"
    >
      {above && (
        <span className="max-w-full self-center @2xl:max-w-[104px] truncate rounded-sm border border-rule bg-code px-1.5 py-px font-mono text-[11.5px]">
          {above}
        </span>
      )}
      <span className="relative block h-0.5 bg-foreground @max-2xl:h-5 @max-2xl:w-0.5">
        <span className="absolute top-[-5px] right-[-2px] border-y-[6px] border-l-[9px] border-y-transparent border-l-foreground @max-2xl:top-auto @max-2xl:right-[-3.5px] @max-2xl:bottom-[-3px] @max-2xl:rotate-90" />
      </span>
      {below && <span className="self-center text-[11.5px] text-muted-foreground">{below}</span>}
    </div>
  );
}
