import { TriangleAlert } from "lucide-react";

import { Button } from "./components/ui/button.js";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "./components/ui/popover.js";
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
        <Button variant="outline" size="sm" className="border-warn text-warn hover:text-warn">
          <TriangleAlert aria-hidden />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-96 overflow-auto">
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
