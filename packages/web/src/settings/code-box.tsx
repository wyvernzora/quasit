import { useLayoutEffect, useRef } from "react";

import type { SignInCode } from "@quasit/api/internal";

import { ConsoleButton } from "../controls/button.js";
import { TextLink } from "../controls/text-link.js";
import { Help } from "../controls/panel.js";
import { useSay } from "../controls/toast.js";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

export const untilText = (endsAt: number) => "until " + clock.format(endsAt);

/** The address comes from the provider, so nothing but a page of the web is made a link. */
const place = (address: string) =>
  address.startsWith("https://") ? (
    <TextLink href={address} target="_blank" rel="noreferrer">
      {address}
    </TextLink>
  ) : (
    address
  );

/**
 * The code of a sign-in, large enough to be typed on another machine, and where to enter it. A focus that is in it when
 * it goes stays with the line that it stands in.
 */
export function CodeBox({ code: { userCode, address, endsAt } }: { readonly code: SignInCode }) {
  const say = useSay();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const leaving = box.current;
    return () => {
      if (leaving?.contains(document.activeElement)) {
        leaving.closest<HTMLElement>("[role=status]")?.focus();
      }
    };
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(userCode);
      say("Copied the code.", "info");
    } catch {
      // The browser has no clipboard for a page that came over plain HTTP.
      say("The browser did not copy the code. Select it and copy it yourself.", "info");
    }
  };
  return (
    <div ref={box} className="flex flex-col gap-2 rounded-md border bg-secondary px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <code className="font-mono text-[20px] leading-tight font-bold tracking-[0.06em] select-all sm:text-[30px]">
          {userCode}
        </code>
        <ConsoleButton small onClick={() => void copy()}>
          Copy
        </ConsoleButton>
      </div>
      <p className="[overflow-wrap:anywhere]">
        Open {place(address)} on any machine, sign in there and enter this code. It holds {untilText(endsAt)}.
      </p>
      <Help>
        OpenAI has to allow sign-in by a code first: in the security settings of ChatGPT for a personal account, or by
        an admin in the permissions of a workspace.
      </Help>
    </div>
  );
}
