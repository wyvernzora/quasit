import type { CallNode } from "../tasks/may-call.js";
import { Box } from "../overview/box.js";
import { taskHash, workflowHash } from "../routes/hashes.js";
import type { Workflow } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";
import { useSay } from "../controls/toast.js";
import { everyText, triggerWords } from "../workflows/words.js";

/** What starts the workflow: the task it polls, which opens that task, or its schedule, which opens its settings. */
export function TriggerBox({ workflow }: { readonly workflow: Workflow }) {
  const words = triggerWords(workflow.trigger);
  const { source, every } = workflow.trigger;
  if ("text" in words) {
    return (
      <Box
        icon="clock"
        title={"Polls " + shortName(source)}
        hint={"Polls " + source}
        sub={every === undefined ? "" : "every " + everyText(every)}
        href={taskHash(source)}
      />
    );
  }
  return (
    <Box
      icon="clock"
      title="On a schedule"
      hint={"On a schedule, " + words.cron + ", " + words.zone}
      sub={
        <>
          <code className="font-mono text-[12px]">{words.cron}</code>, {words.zone}
        </>
      }
      href={workflowHash(workflow.id, "config")}
    />
  );
}

interface CallProps {
  readonly node: CallNode;
  /** The line under its name, when that says more than what the target is. */
  readonly line?: string;
  /** Whether the task is granted it and never calls it. */
  readonly uncalled?: boolean;
}

/** A box for what the task may call: a task opens its page, a connection's tool the connections, a built-in says so. */
export function CallBox({ node, line = node.sub, uncalled = false }: CallProps) {
  const say = useSay();
  const href =
    node.task !== undefined
      ? taskHash(node.task)
      : node.builtIn || node.sub === "Does not exist"
        ? undefined
        : "#connections";
  return (
    <Box
      icon={uncalled ? "broken" : node.icon}
      title={node.title}
      hint={node.target + ", " + line}
      sub={line}
      warns={uncalled || node.writes === true}
      uncalled={uncalled}
      bad={node.broken === true}
      {...(href !== undefined && { href })}
      {...(node.builtIn && {
        onClick: () => {
          say(node.target + " is built into Quasit.", "info");
        },
      })}
    />
  );
}
