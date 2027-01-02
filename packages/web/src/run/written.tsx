import { useEffect } from "react";

import type { ToldRun, ToolList } from "@quasit/api/internal";

import { Icon } from "../controls/icon.js";
import { readTools, toolList } from "../task/grant-tool/tools.js";
import { readOnlyOf } from "../task/may-call/grants.js";
import type { Call } from "../trace/call-tree.js";
import { flatCalls } from "../trace/tree-rows.js";

/** So many are named, and the others counted. */
const mostNamed = 5;

const readingMethods: readonly unknown[] = ["GET", "HEAD", "OPTIONS"];

interface HttpInput {
  readonly method?: unknown;
  readonly path?: unknown;
}

const httpInput = ({ input }: Call) => (input?.value ?? {}) as HttpInput;

/** Whether a call only reads, by its method or by what its tool says of itself now. */
const isReading = (call: Call, tools: ToolList | undefined) =>
  call.driver === "http"
    ? readingMethods.includes(httpInput(call).method)
    : call.target !== undefined && readOnlyOf({ target: call.target }, tools) === true;

/** Whether a call wrote, or nothing where that is not known, as of one that failed after it can have been sent. */
function isWrite(call: Call, tools: ToolList | undefined) {
  // What the server saw of the call counts for more than what its tool says of itself now.
  if (call.uncertainEffect) {
    return undefined;
  }
  if (call.input === undefined || isReading(call, tools)) {
    return false;
  }
  const isBuiltin = call.target?.kind === "builtin";
  if (call.status !== "succeeded") {
    return isBuiltin ? false : undefined;
  }
  if (call.driver === "http") {
    return hasWritten(call);
  }
  // That a tool of a connection only reads is a claim, and most that do make none.
  return isBuiltin && tools !== undefined ? true : undefined;
}

/** Whether the service took a request. What it refused wrote nothing. */
function hasWritten({ output }: Call) {
  const { status = 0 } = (output?.value ?? {}) as { readonly status?: number };
  if (status >= 400 && status < 500) {
    return false;
  }
  return status >= 200 && status < 300 ? true : undefined;
}

function callText(call: Call) {
  const { method, path } = httpInput(call);
  return call.driver === "http" ? [call.name, method, path].join(" ") : call.name;
}

/** The calls in words, those that read alike once with their number. */
function callsText(calls: readonly Call[]) {
  const counts = new Map<string, number>();
  for (const text of calls.map(callText)) {
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  const texts = [...counts].map(([text, count]) => text + (count > 1 ? " (" + String(count) + " times)" : ""));
  const others = texts.length - mostNamed;
  return texts.slice(0, mostNamed).join(", ") + (others > 0 ? " and " + String(others) + " more" : "") + ".";
}

/** What the tools called in this tree wrote, and which can have written, a sentence each where there are any. */
export function writtenTexts(calls: readonly Call[], tools: ToolList | undefined) {
  const called = flatCalls(calls).flatMap(({ call }) => (call.task ? [] : [call]));
  const sure = called.filter(call => isWrite(call, tools) === true);
  const unsure = called.filter(call => isWrite(call, tools) === undefined);
  return [
    ...(sure.length > 0 ? ["Before it failed, the run wrote with " + callsText(sure)] : []),
    ...(unsure.length > 0 ? ["The run can have written with " + callsText(unsure)] : []),
  ];
}

/** What a run that failed had written by then. A test can have answered the calls of its run, so nothing for one. */
export function Written({ run, calls }: Pick<ToldRun, "run"> & { readonly calls: readonly Call[] }) {
  return run.status === "failed" && !run.test && <WrittenCalls calls={calls} />;
}

/** Until the tools are read, those that only read are told too, so that nobody misses a write. */
function WrittenCalls({ calls }: { readonly calls: readonly Call[] }) {
  const { value: tools } = toolList.useSnapshot();
  const needsTools = flatCalls(calls).some(({ call: { task, driver } }) => !task && driver !== "http");
  useEffect(() => {
    if (needsTools) {
      void readTools();
    }
  }, [needsTools]);
  return writtenTexts(calls, tools).map(text => (
    <div key={text} className="flex items-start gap-1.5">
      <Icon name="info" className="mt-0.5" />
      <span className="min-w-0 break-words">{text}</span>
    </div>
  ));
}
