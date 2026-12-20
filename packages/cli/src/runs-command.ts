import { createRunInspector, type RunReader } from "@quasit/core";

const usage = [
  "Usage:",
  "  quasit runs list",
  "  quasit runs show <runId>",
  "  quasit runs chat <runId> <invocationId>",
  "  quasit runs inspect <runId> <invocationId>",
].join("\n");

/** Handle argv after the executable. The host supplies the authorized reader and owns process exit. */
export async function runsCommand(
  args: readonly string[],
  reader: RunReader,
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  const [group, command, runId, invocationId] = args;
  const inspector = createRunInspector(reader);
  if (group === "runs") {
    try {
      if (command === "list" && args.length === 2) {
        for await (const summary of inspector.list()) output.log(JSON.stringify(summary));
        return 0;
      }
      if (command === "show" && runId && args.length === 3) {
        const tree = await inspector.tree(runId);
        if (tree) output.log(JSON.stringify(tree, null, 2));
        else output.error("Run not found");
        return tree ? 0 : 1;
      }
      if (command === "chat" && runId && invocationId && args.length === 4) {
        const conversation = await inspector.conversation(runId, invocationId);
        if (conversation) output.log(JSON.stringify(conversation, null, 2));
        else output.error("Conversation not found");
        return conversation ? 0 : 1;
      }
      if (command === "inspect" && runId && invocationId && args.length === 4) {
        const details = await inspector.invocation(runId, invocationId);
        if (details) output.log(JSON.stringify(details, null, 2));
        else output.error("Invocation not found");
        return details ? 0 : 1;
      }
    } catch {
      output.error("History unavailable");
      return 1;
    }
  }
  output.error(usage);
  return 2;
}
