import { Icon } from "../../controls/icon.js";
import { TextLink } from "../../controls/text-link.js";
import { automationHash } from "../../routes/hashes.js";

import type { LiveAutomation } from "./entries.js";
import { useStanding } from "./standing.js";

interface Props {
  readonly automation: LiveAutomation;
}

/** That an automation which is on cannot run, with the first reason, as its row has it. */
export function CannotRun({ automation }: Props) {
  const [first] = useStanding(automation).reasons;
  return (
    first &&
    automation.enabled && (
      <span className="mt-0.5 block text-[12.5px] wrap-anywhere text-warn">
        <Icon name="broken" className="mr-1 inline size-3.5 align-[-2px]" />
        <strong>Cannot run.</strong> {first.text}
      </span>
    )
  );
}

/** All reasons why an automation cannot run, each with a link to where it is repaired, as its page has them. */
export function CannotRunNote({ automation }: Props) {
  const { automationId, enabled } = automation;
  const { reasons } = useStanding(automation);
  const own = { text: "Open Configuration", href: automationHash(automationId, "config") };
  return (
    reasons.length > 0 && (
      <section
        aria-labelledby="cannot-run"
        className="flex flex-col gap-2 rounded-lg border-[1.5px] border-warn-border bg-warn-fill px-4 py-3 wrap-anywhere"
      >
        <h2 id="cannot-run" className="flex items-center gap-1.5 text-[16px] font-bold text-warn">
          <Icon name="broken" />
          {enabled ? "Cannot run" : "Cannot be switched on"}
        </h2>
        <ul className="flex flex-col gap-1">
          {reasons.map(({ text, open = own }) => (
            <li key={text}>
              {text} <TextLink href={open.href}>{open.text}</TextLink>
            </li>
          ))}
        </ul>
      </section>
    )
  );
}
