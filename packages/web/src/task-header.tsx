import { HardDrive } from "lucide-react";

import { Badge } from "./components/ui/badge.js";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./components/ui/breadcrumb.js";
import { kindText, type TaskEntry } from "./tasks.js";

/** The task's place under the tasks, its name, its kind, whether its files come from a mount, and its description. */
export function TaskHeader({ task }: { readonly task: TaskEntry }) {
  return (
    <header className="flex flex-col gap-2">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="#tasks">Tasks</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="font-mono">{task.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-semibold">{task.name}</h1>
        <Badge variant="outline">{kindText(task.driver)}</Badge>
        {task.path === undefined && (
          <Badge variant="secondary">
            <HardDrive aria-hidden />
            Files from a mount
          </Badge>
        )}
      </div>
      <p className="text-muted-foreground">{task.description}</p>
    </header>
  );
}
