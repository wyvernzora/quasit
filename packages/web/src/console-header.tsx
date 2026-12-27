import { get } from "./api.js";
import { Separator } from "./components/ui/separator.js";
import { SidebarTrigger } from "./components/ui/sidebar.js";
import { usePoll } from "./hooks.js";
import { ProblemsButton } from "./problems-button.js";
import type { Problem } from "./settings.js";
import { type CommitAnswer, versionText } from "./version.js";

/** The commit the server runs, read once when the page loads. */
function Version() {
  const { data, error } = usePoll(() => get<CommitAnswer>("/commit"), 0, false, "commit");
  if (error !== undefined) return <span className="text-destructive">Version unknown: {error}</span>;
  if (data === undefined) return null;
  const { label, commit } = versionText(data);
  return (
    <span className="flex items-baseline gap-2">
      <span className="font-medium">{label}</span>
      {commit !== undefined && <code className="text-muted-foreground">{commit}</code>}
    </span>
  );
}

interface Props {
  readonly notice: string;
  readonly problems: readonly Problem[] | undefined;
}

/**
 * The bar across the content column: the sidebar's fold button, the version in view, the page's last notice and the
 * server's problems.
 */
export function ConsoleHeader({ notice, problems }: Props) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 text-sm">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
      <Version />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{notice}</span>
      <ProblemsButton problems={problems} />
    </header>
  );
}
