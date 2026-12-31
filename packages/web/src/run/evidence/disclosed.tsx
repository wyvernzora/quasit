import { Chip } from "../../controls/chip.js";
import { Help } from "../../controls/panel.js";

/** Content that was recorded, or that it is kept from the viewer. */
export type Disclosed<T> =
  { readonly value: T; readonly redacted?: never } | { readonly redacted: true; readonly value?: never };

export const redactedChip = <Chip tone="note">redacted</Chip>;

/** A recorded text, character for character. */
export function RecordedText({ text }: { readonly text: Disclosed<string> | undefined }) {
  if (text === undefined) {
    return <Help>Nothing was recorded.</Help>;
  }
  return text.redacted ? <span>{redactedChip}</span> : <pre className="font-mono text-[12px]">{text.value}</pre>;
}
