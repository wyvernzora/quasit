import { ArrowRight, Braces, Clock, Plug, Repeat } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card.js";
import { bindingText } from "./overview.js";
import { Box, BoxGroup } from "./overview-box.js";
import { taskHash } from "./route.js";
import { triggerText } from "./settings.js";
import { WorkflowState } from "./status-mark.js";
import { kindText, type Starter, type TaskEntry } from "./tasks.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly starters: readonly Starter[];
  readonly callers: readonly string[];
}

const heading = "text-sm font-medium text-muted-foreground";

const arrow = (
  <ArrowRight className="size-5 shrink-0 self-center justify-self-center text-muted-foreground" aria-hidden />
);

/** What starts the task and which tasks call it, the task itself, and what it may call, joined by arrows. */
export function TaskOverview({ task, tasks, starters, callers }: Props) {
  const kindOf = (name: string) => kindText(tasks.find(entry => entry.name === name)?.driver ?? "");
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Overview</CardTitle>
        <CardDescription>What starts it, and what it may call</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)_2rem_minmax(0,1fr)] gap-x-2 gap-y-3">
        <h3 className={heading}>Started by</h3>
        <h3 className={heading + " col-start-3"}>Task</h3>
        <h3 className={heading + " col-start-5"}>May call</h3>
        <div className="flex min-w-0 flex-col gap-6 self-center">
          <BoxGroup
            title="Started by"
            empty="Nothing starts it"
            items={starters}
            render={({ workflow, status }) => (
              <Box
                icon={workflow.trigger.source === "schedule" ? Clock : Repeat}
                title={workflow.name}
                href="#workflows"
              >
                <span>{triggerText(workflow.trigger)}</span>
                <WorkflowState status={status} />
              </Box>
            )}
          />
          <BoxGroup
            title="Called by"
            heading
            empty="No task calls it"
            items={callers}
            render={name => (
              <Box icon={Braces} title={name} href={taskHash(name)}>
                {kindOf(name)}
              </Box>
            )}
          />
        </div>
        {arrow}
        <div className="min-w-0 self-center">
          <Box icon={Braces} title={task.name} current>
            {kindText(task.driver)}
          </Box>
        </div>
        {arrow}
        <div className="min-w-0 self-center">
          <BoxGroup
            title="May call"
            empty="Calls nothing"
            items={task.tools.map(binding => bindingText(binding, tasks))}
            render={binding => (
              <Box
                icon={binding.task === undefined ? Plug : Braces}
                title={binding.target}
                {...(binding.task === undefined ? {} : { href: taskHash(binding.task) })}
              >
                <span className="truncate">
                  {[binding.kind, binding.alias && "as " + binding.alias, binding.pinned].filter(Boolean).join(" · ")}
                </span>
              </Box>
            )}
          />
        </div>
      </CardContent>
    </Card>
  );
}
