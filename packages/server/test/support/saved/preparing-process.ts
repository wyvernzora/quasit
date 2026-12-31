import type { TaskFormat } from "@quasit/core";

import { checkSelection } from "../../../dist/saved/check/content/check.js";
import { type SelectionCheck, serveJobs } from "../../../dist/saved/prepare/worker/serve.js";

/** What a source that starts with one of these words does to the process. Any other is its own artifact. */
const doings: Record<string, (rest: string) => void> = {
  throw(text) {
    throw new Error(text);
  },
  loop() {
    // Tells the test that it has begun, since the process does not come to answer.
    process.kill(process.ppid, "SIGUSR2");
    for (;;) {
      // Until the process is ended.
    }
  },
  exhaust() {
    const kept: number[][] = [];
    for (;;) {
      kept.push(Array.from({ length: 10_000 }, (_, index) => index));
    }
  },
  exit() {
    process.exit();
  },
  garble() {
    process.send?.({ versionId: "another", outcome: { state: "damaged" } });
  },
  /** Answers as many bytes, and what follows as their digest, for a request that `stored` made. */
  forge(answer) {
    const [bytes, digest] = answer.split(" ");
    const outcome = { state: "prepared", bytes: new Uint8Array(Number(bytes)), digest };
    process.send?.({ versionId: "a-v1", outcome });
  },
  print(text) {
    console.log(text);
    console.error(text);
  },
};

const scripted: TaskFormat = {
  file: "task.ts",
  prepare: () => source => {
    const [word = "", ...rest] = source.split(" ");
    doings[word]?.(rest.join(" "));
    const made = word === "environment" ? "names: " + Object.keys(process.env).join() : source;
    return { version: 1, payload: { source: made } };
  },
};

/** A check does what the ID of its snapshot says first. */
const scriptedCheck: SelectionCheck = async (job, limits) => {
  const { snapshotId, attemptId } = job.subject;
  const [word = "", ...rest] = snapshotId.split(" ");
  doings[word]?.(rest.join(" "));
  const result = await checkSelection(job, limits);
  if (result.state === "unavailable") {
    return result;
  }
  const { tasks } = result.report;
  switch (word) {
    case "earlier":
      return { ...result, attemptId: "earlier" };
    case "part":
      return { ...result, report: { ...result.report, tasks: tasks.slice(1) } };
    case "pass":
      return { state: "passed", attemptId } as never;
    default:
      return result;
  }
};

serveJobs({ typescript: scripted }, scriptedCheck);
