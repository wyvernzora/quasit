import type { Problem } from "../settings/document.js";
import { ReviewButton } from "../review/button.js";
import { VersionMenu } from "../version/menu.js";

import { AskBox } from "./ask-box.js";
import { ProblemsButton } from "./problems-button.js";

interface Props {
  readonly notice: string;
  readonly problems: readonly Problem[] | undefined;
}

/**
 * The bar across the content column: the version in view with the way to its review, the box for asking for a change, the page's last notice
 * and the server's problems.
 */
export function ConsoleHeader({ notice, problems }: Props) {
  return (
    <header className="surround flex h-[58px] flex-none items-center gap-4">
      <div className="flex flex-none items-center gap-2.5">
        <VersionMenu />
        <ReviewButton />
      </div>
      <AskBox />
      {notice && <span className="min-w-0 truncate text-muted-foreground">{notice}</span>}
      <ProblemsButton problems={problems} />
    </header>
  );
}
