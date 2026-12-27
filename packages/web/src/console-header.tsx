import { AskBox } from "./ask-box.js";
import { ProblemsButton } from "./problems-button.js";
import type { Problem } from "./settings.js";
import { VersionMenu } from "./version-menu.js";

interface Props {
  readonly notice: string;
  readonly problems: readonly Problem[] | undefined;
}

/**
 * The bar across the content column: the version in view, the box for asking for a change, the page's last notice
 * and the server's problems.
 */
export function ConsoleHeader({ notice, problems }: Props) {
  return (
    <header className="flex h-[58px] flex-none items-center gap-4 border-b bg-card px-[18px]">
      <VersionMenu />
      <AskBox />
      {notice && <span className="min-w-0 truncate text-muted-foreground">{notice}</span>}
      <span className="flex-[0_0_4px]" />
      <ProblemsButton problems={problems} />
    </header>
  );
}
