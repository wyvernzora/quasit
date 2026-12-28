import { useEffect } from "react";

import type { RunSummary } from "../api/client.js";
import { callName } from "../trace/call-facts.js";
import { CodeBlock, Part } from "../code/blocks.js";
import { shortCommit } from "../runs/words.js";
import type { Call } from "../trace/call-tree.js";

import { type SourceFiles, sourceFor, type SourceLoad, type Sources } from "./source.js";
import { toolLabel, toolSignature } from "./call-code.js";

interface Props {
  readonly run: RunSummary;
  readonly call: Call;
  readonly sources: Sources;
  readonly load: (task: string) => void;
}

type SourceFile = SourceFiles["files"][number];

const notKept = <p className="text-muted-foreground">The code of this run was not kept.</p>;

/**
 * The code a call ran: for a task its implementation at the run's commit, read once per task while the run is open,
 * and for a tool its signature from what the trace recorded. A run whose code history does not hold says so.
 */
export function CodeThatRan({ run, call, sources, load }: Props) {
  const kept = run.commit !== undefined && run.overlayDigest === undefined;
  useEffect(() => {
    if (call.task && kept) {
      load(call.name);
    }
  }, [call.task, call.name, kept]);
  if (!call.task) {
    return (
      <Part title={<Title text={call.name + ": " + toolLabel(call)} />}>
        <CodeBlock lines={toolSignature(call)} path="signature.ts" />
      </Part>
    );
  }
  const loaded = kept ? sourceFor(sources, call.name) : undefined;
  const file = loaded && "files" in loaded ? loaded.files.find(each => each.name !== "task.yaml") : undefined;
  const atCommit = run.commit === undefined ? "" : " at " + shortCommit(run.commit);
  return (
    <Part title={<Title text={callName(call) + (file ? "/" + file.name + atCommit : "")} />}>
      {ranCode(kept, loaded, file)}
    </Part>
  );
}

function ranCode(kept: boolean, loaded: SourceLoad | undefined, file: SourceFile | undefined) {
  if (!kept || (loaded && "error" in loaded && loaded.error.startsWith("not_found"))) {
    return notKept;
  }
  if (loaded && "error" in loaded) {
    return <p className="text-bad">The code could not be read: {loaded.error}</p>;
  }
  if (file) {
    return <CodeBlock lines={file.text.split("\n")} path={file.name} />;
  }
  return <p className="text-muted-foreground">Reading the code…</p>;
}

function Title({ text }: { readonly text: string }) {
  return (
    <>
      Code that ran: <span className="font-mono text-[12.5px] font-medium">{text}</span>
    </>
  );
}
