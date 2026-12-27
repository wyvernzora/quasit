import { ConsoleButton } from "./console-button.js";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "./components/ui/popover.js";
import { Icon } from "./icon.js";
import { problemsLabel } from "./problems.js";
import type { Problem } from "./settings.js";

/**
 * The count of what the server reports it cannot run, which opens the list in the server's order and words. With no
 * problem, or before the settings were read, it shows nothing.
 */
export function ProblemsButton({ problems = [] }: { readonly problems?: readonly Problem[] | undefined }) {
  const label = problemsLabel(problems.length);
  if (label === undefined) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <ConsoleButton look="warning" className="m-0 h-10 flex-none rounded-[10px]">
          <Icon name="broken" />
          {label}
        </ConsoleButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={14}
        alignOffset={8}
        className="max-h-[70vh] w-96 overflow-auto shadow-[0_14px_32px_rgba(15,17,21,.24),0_2px_6px_rgba(15,17,21,.12)] dark:bg-secondary dark:shadow-[0_14px_32px_rgba(0,0,0,.6)]"
      >
        <PopoverHeader>
          <PopoverTitle>What the server cannot run</PopoverTitle>
        </PopoverHeader>
        <ol className="mt-3 flex flex-col gap-3 text-sm">
          {problems.map((problem, index) => (
            <li key={String(index) + problem.path}>
              <code className="font-medium text-warn">{problem.code}</code>
              <p className="break-words text-muted-foreground">{problem.message}</p>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  );
}
