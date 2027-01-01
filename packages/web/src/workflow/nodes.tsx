import type { CallNode } from "../tasks/may-call.js";
import { Box } from "../overview/box.js";
import { taskHash } from "../routes/hashes.js";
import { useSay } from "../controls/toast.js";

interface CallProps {
  readonly node: CallNode;
  /** The line under its name. */
  readonly line: string;
}

/** A box for what the task may call: a task opens its page, a connection's tool the connections, a built-in says so. */
export function CallBox({ node, line }: CallProps) {
  const say = useSay();
  const href =
    node.task !== undefined
      ? taskHash(node.task)
      : node.builtIn || node.sub === "Does not exist"
        ? undefined
        : "#connections";
  return (
    <Box
      icon={node.icon}
      title={node.title}
      hint={node.target + ", " + line}
      sub={line}
      warns={node.writes === true}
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
