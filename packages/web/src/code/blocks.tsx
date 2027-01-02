import type { ReactNode } from "react";

import { jsonLines, payloadShown } from "../format/json-lines.js";
import type { Payload } from "../trace/payload.js";

import { paint, type TokenKind } from "./paint.js";

/** A labelled part of the call panel: a small heading over what it holds. */
export function Part({ title, children }: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className="text-[13px] font-bold text-ink-2">{title}</h3>
      {children}
    </div>
  );
}

const chip =
  "rounded-[3px] border-[1.5px] border-dashed border-muted-foreground px-[5px] font-sans text-[11.5px] font-semibold text-ink-2";

/**
 * A recorded payload printed in a grey box, keys in blue, each level indented, the empty string, each value the
 * capture policy hid and a value nested too deep to print marked; or `none`, or that nothing was recorded, in its place.
 */
export function JsonBlock({
  payload,
  none,
}: {
  readonly payload: Payload | undefined;
  readonly none?: string | undefined;
}) {
  const shown = payloadShown(payload);
  const text = none ?? ("none" in shown ? shown.none : undefined);
  return (
    <div className="rounded-md border border-hairline bg-muted px-2.5 py-2">
      {text !== undefined || "none" in shown ? (
        <span className="text-[12.5px] text-muted-foreground">{text}</span>
      ) : (
        <div className="font-mono text-[12px] leading-[19px] [overflow-wrap:anywhere]">
          {jsonLines(shown.value, shown.redacted).map((line, index) => (
            <div key={index} style={{ paddingLeft: line.depth * 14 }}>
              <span className="text-json-key">{line.key}</span>
              <span>{line.value}</span>
              {line.redacted && <span className={chip}>redacted</span>}
              <span>{line.comma}</span>
              {line.empty && <span className={"ml-1.5 " + chip}>empty string</span>}
              {line.deep && <span className={"ml-1.5 " + chip}>nested too deep to show</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const colours: Readonly<Record<TokenKind, string>> = {
  keyword: "text-code-keyword",
  string: "text-code-string",
  comment: "text-code-comment",
  number: "text-code-number",
  key: "text-json-key",
  text: "",
};

/** Code as the design's code view shows it: numbered lines in a bordered box that scrolls past 300 pixels. */
export function CodeBlock({ lines, path }: { readonly lines: readonly string[]; readonly path: string }) {
  return (
    <div className="max-h-[300px] overflow-auto rounded-md border border-hairline">
      <CodeLines lines={lines} path={path} />
    </div>
  );
}

interface LinesProps {
  readonly lines: readonly string[];
  readonly path: string;
  /** The line numbers to mark as the design marks a line a problem names. */
  readonly marked?: ReadonlySet<number>;
}

/** Numbered lines of code, painted by the language of `path`, the lines in `marked` on the design's error colours. */
export function CodeLines({ lines, path, marked }: LinesProps) {
  return (
    <div className="overflow-auto py-2 font-mono text-[12.5px] leading-[19px]">
      {lines.map((line, index) => (
        <div
          key={index}
          data-marked={marked?.has(index + 1)}
          className="group flex min-h-[19px] whitespace-pre data-[marked=true]:bg-[#fbe4e1] dark:data-[marked=true]:bg-bad-fill"
        >
          <span
            aria-hidden="true"
            className="w-11 flex-none pr-3.5 text-right text-[#68717d] group-data-[marked=true]:text-bad dark:text-muted-foreground dark:group-data-[marked=true]:text-bad"
          >
            {index + 1}
          </span>
          <span>
            {paint(line, path).map((token, at) => (
              <span key={at} className={colours[token.kind]}>
                {token.text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}
