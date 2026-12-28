import { parseArgs } from "node:util";

import { RejectedCheck } from "../drafts/refusal.js";
import { printable } from "../json/printable.js";
import { publishCheckout, shortCommit } from "../publish/checkout.js";

import { defaultServer } from "./default-server.js";
import { failureLine } from "./failure.js";

export const publishUsage =
  "Usage: quasit publish --message <text> [--server <url>] [--workspace <dir>] [--draft <name>]";

/**
 * Handle the `publish` arguments that follow the executable's command: publish the checkout's changes through a draft,
 * print the server's answer as indented JSON and say on `error` that the checkout must fetch the new commit. Resolves
 * with 0, or prints why it stopped to `error`, and a check that refused it to `log`, and resolves with 1.
 */
export async function publishCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  const values = parsePublishFlags(args);
  if (values?.message === undefined) {
    output.error(publishUsage);
    return 1;
  }
  try {
    const workspace = values.workspace ?? process.cwd();
    const request = { server: values.server, workspace, draft: values.draft, message: values.message };
    const answer = await publishCheckout(request, output);
    output.log(printable(JSON.stringify(answer, null, 2)));
    output.error(
      `The server's repository now holds ${shortCommit(answer.commit)}: fetch it and move the checkout onto it before its next check, run, test or publish`,
    );
    return 0;
  } catch (error) {
    if (error instanceof RejectedCheck) {
      output.log(printable(JSON.stringify({ ...error.check, references: undefined }, null, 2)));
    }
    output.error(failureLine(error, "The checkout could not be published"));
    return 1;
  }
}

function parsePublishFlags(args: readonly string[]) {
  try {
    const options = {
      server: { type: "string", default: defaultServer },
      workspace: { type: "string" },
      message: { type: "string" },
      draft: { type: "string", default: "checkout" },
    } as const;
    return parseArgs({ args: [...args], options, strict: true, allowPositionals: false }).values;
  } catch {
    return undefined;
  }
}
