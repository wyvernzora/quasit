import type { ReadRun200 } from "@quasit/api";
import { caseText, parseCase, recordedCase } from "@quasit/catalog/case";

import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";

import { writeCase } from "./files.js";

/**
 * Save the case that replays a run that succeeded, printing each warning and then where it was written. A case the
 * catalog's rule refuses, such as one a driver recorded deeper than a case may nest, is not written, since no replay
 * could read it.
 */
export async function saveCase(answer: ReadRun200, directory: string, name: string, output: Pick<Console, "error">) {
  if (answer.run.status !== "succeeded") {
    throw new ClientError("The run did not succeed, so no case was saved");
  }
  const warn = (line: string) => {
    output.error(printable(line));
  };
  const recorded = recordedCase(answer, warn);
  if ("fault" in recorded) {
    throw new ClientError(recorded.fault);
  }
  const saved = recorded.case;
  const checked = parseCase(caseText(saved));
  if ("fault" in checked) {
    throw new ClientError("The case breaks the rule of a case, so no case was saved: " + checked.fault);
  }
  // The request `quasit test` sends to replay it, which the server reads only up to its body ceiling.
  const { input, answers } = saved;
  const bytes = Buffer.byteLength(JSON.stringify({ task: answer.run.task, input, test: { answers } }));
  if (bytes > 1_048_576) {
    warn(
      `Warning: replaying the case sends ${String(bytes)} bytes, more than 1,048,576, so the server's limits.maxBytes must allow it`,
    );
  }
  output.error("Saved the case " + (await writeCase(directory, name, saved)));
}
