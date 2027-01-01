import { expect, it } from "vitest";

import type { Incompleteness, ShownStep } from "../../../../dist/durable/history/inspect/trace.js";
import type { RunFact } from "../../../../dist/durable/history/tree/facts.js";
import { factsOfTrace } from "../../../../dist/durable/history/tree/steps.js";

import { start, tokens } from "./facts.js";

type Tag = ShownStep["tag"];
type Crafted = readonly [path: string, tag: Tag, body: object];

/** The facts of a trace that has these steps after the first. */
function factsOf(steps: readonly Crafted[], incomplete: readonly Incompleteness[] = [], showsConversation = true) {
  const shown = steps.map(([path, tag, body], n) => ({ position: n + 1, path, tag, body: { at: start + n, ...body } }));
  return factsOfTrace({ status: "SUCCESS", steps: shown as ShownStep[], incomplete }, showsConversation);
}

const system = { role: "system", content: "Be brief.", toolsAdded: [] };
const user = (content: string) => ({ role: "user", content: [{ type: "text", text: content }] });
const call = (id: string, name = "look") => ({ type: "toolCall", id, name, arguments: {} });
const replied = (toolCallId: string) => ({
  ...{ role: "toolResult", toolCallId, toolName: "look", isError: false },
  content: [{ type: "text", text: "seen" }],
});
const response = (content: object[], stopReason = "toolUse") => ({
  ...{ role: "assistant", stopReason, usage: tokens(1, 1) },
  content: [{ type: "thinking", thinking: "private" }, ...content],
});

/** The requests of one task, each with its answer, at the places that they take. */
function requests(...asked: [ask: object, answer: object][]): Crafted[] {
  return asked.flatMap(([ask, answer], n): Crafted[] => {
    const path = `0/${String(n)}`;
    const place = { attempt: n, provider: "p", model: "m", summary: false, kept: 0, messages: [] };
    return [
      [path, "ask", { ...place, ...ask }],
      [path, "answer", { status: "succeeded", requests: 1, usage: tokens(1, 1), ...answer }],
    ];
  });
}

/** What a turn or a retry tells, with its messages by their roles and texts. */
function told(fact: RunFact) {
  if (fact.type === "turn") {
    const said = (fact.messages.value ?? []).map(message =>
      message.role === "assistant" ? `assistant ${message.stopReason}` : `${message.role} ${message.text}`,
    );
    return { turn: [fact.index, fact.attempt], said, usage: fact.usage };
  }
  return fact.type === "retry" ? { retry: fact.reason, attempt: fact.attempt, usage: fact.usage } : fact;
}

const nothing = tokens(0, 0);
const atLeast = { ...tokens(1, 1), complete: false };
const part = { input: 10, complete: false } as const;
const first = { messages: [system, user("Go")] };
const again = { retry: "provider", kept: 2 };
const failure = { category: "other", retryable: true };
const failed = { response: response([], "error"), failure };
const done = { output: { response: response([call("b", "submit_response")]) } };
const opened = ["system Be brief.", "user Go"];

it.each<[string, Crafted[], object[]]>([
  [
    "a request whose answer was lost and the one after it",
    requests([first, { output: { lost: true }, usage: part }], [again, done]),
    [
      { turn: [0, 0], said: [...opened, "assistant error"], usage: part },
      { retry: "provider", attempt: 1 },
      { turn: [0, 1], said: ["assistant toolUse"], usage: tokens(1, 1) },
    ],
  ],
  [
    "a request that was not sent, and an error that told no tokens",
    requests(
      [first, { output: { unsent: "connection" }, usage: nothing }],
      [again, { output: failed, usage: nothing }],
      [again, done],
    ),
    [
      { turn: [0, 0], said: [...opened, "assistant error"], usage: nothing },
      { retry: "provider", attempt: 1 },
      { turn: [0, 1], said: ["assistant error"], usage: undefined },
      { retry: "provider", attempt: 2 },
      { turn: [0, 2], said: ["assistant toolUse"], usage: tokens(1, 1) },
    ],
  ],
  [
    "a request that was refused before it was sent",
    requests([first, { status: "cancelled", error: "cancelled", message: "private", usage: undefined }]),
    [{ turn: [0, 0], said: opened, usage: nothing }],
  ],
  [
    "a conversation that grew too long and was summarized in two requests",
    requests(
      [first, { output: { response: response([call("a")]) } }],
      [
        { kept: 2, messages: [response([call("a")]), replied("a")] },
        { output: { ...failed, failure: { category: "other", overflow: true } }, usage: nothing },
      ],
      [{ summary: true, retry: "compaction", messages: [user("Summarize")] }, { output: failed }],
      [{ summary: true, messages: [user("Summarize the rest")] }, done],
      [{ messages: [system, user("Summary"), response([call("a")]), replied("a")] }, done],
      [{ kept: 4, messages: [response([call("b")]), user("Submit")], retry: "missing" }, done],
      [{ summary: true, retry: "compaction", messages: [user("Summarize")] }, done],
      [{ messages: [system, user("Summary"), user("Submit")], retry: "missing" }, done],
    ),
    [
      { turn: [0, 0], said: [...opened, "assistant toolUse", "tool seen"], usage: tokens(1, 1) },
      { turn: [1, 1], said: ["assistant error"] },
      { retry: "compaction", attempt: 2, usage: atLeast },
      { retry: "compaction", attempt: 3, usage: tokens(1, 1) },
      { turn: [1, 4], said: ["assistant toolUse"], usage: tokens(1, 1) },
      { retry: "missing", attempt: 5 },
      { turn: [2, 5], said: ["user Submit", "assistant toolUse"], usage: tokens(1, 1) },
      { retry: "compaction", attempt: 6, usage: tokens(1, 1) },
      { retry: "missing", attempt: 7 },
      { turn: [3, 7], said: ["user Submit", "assistant toolUse"], usage: tokens(1, 1) },
    ],
  ],
])("tells %s", (_, steps, expected) => {
  expect(factsOf(steps).map(told)).toEqual(expected);
});

const ending = (error: string, more: object = {}) => ({
  ...{ status: error === "cancelled" ? error : "failed", error, message: "private", usage: undefined, ...more },
});
const given = { usage: tokens(1, 1) };

it.each<[string, object, object | undefined]>([
  ["had no credentials", ending("provider", { requests: 0 }), nothing],
  ["was given up before it was sent", ending("timeout"), nothing],
  ["had lost a lease", ending("lease_lost", { usage: nothing }), nothing],
  ["was given up in its answer", ending("timeout", { handedOff: true, ...given }), atLeast],
  ["was given up before its answer", ending("cancelled", { handedOff: true }), undefined],
  ["may have been refused or sent", ending("limit"), undefined],
  ["passed a limit with its answer", ending("limit", given), atLeast],
  ["met an error in its answer", { output: failed, ...given }, atLeast],
  ["met an error at once", { output: failed, usage: nothing }, undefined],
])("tells what a request used that %s", (_, answer, usage) => {
  const [fact] = factsOf(requests([first, answer]));
  if (fact?.type !== "turn") {
    throw new Error("A request is a turn");
  }
  expect(fact.usage).toEqual(usage);
  const stated = (fact.messages.value ?? []).map(message => message.role === "assistant" && message.usage);
  // The message of the answer, if there is one, says the same.
  expect(stated).toEqual([false, false, ...("output" in answer ? [usage] : [])]);
});

const sent = { name: "desk/look", driver: "mcp", input: {} };
const ended = { status: "succeeded", output: {}, chargedBytes: 0 };
const late = { status: "failed", error: "timeout", message: "private", chargedBytes: 0 };
const cancelled = { ...late, status: "cancelled", error: "cancelled" };
const unanswered = ["missing_end"] as const;

it.each<[string, object, object | undefined, readonly Incompleteness[], true?]>([
  ["was answered", sent, ended, []],
  ["ran out of time before it was sent", sent, late, []],
  ["ran out of time after it was sent", sent, { ...late, handedOff: true }, [], true],
  ["was never answered", sent, undefined, unanswered, true],
  ["has no answer yet", sent, undefined, ["active"]],
  ["is the last one that was read", sent, undefined, ["limit"]],
  ["was live in a test and never answered", { ...sent, mode: "live" }, undefined, unanswered, true],
  ["was answered by a test", { ...sent, mode: "mocked" }, undefined, unanswered],
  ["changes what the server stores", { ...sent, driver: "host" }, undefined, unanswered, true],
  ["ran out of time as the server stored its change", { ...sent, driver: "host" }, late, [], true],
  ["was cancelled before the server could store its change", { ...sent, driver: "host" }, cancelled, []],
  [
    "was over a limit before the server could store its change",
    { ...sent, driver: "host" },
    { ...late, error: "limit" },
    [],
  ],
  [
    "was over a limit with the answer to its change",
    { ...sent, driver: "host" },
    { ...late, error: "limit", chargedBytes: 2 },
    [],
    true,
  ],
  ["changed nothing of what the server stores", { ...sent, driver: "host" }, { ...late, error: "tool" }, []],
  ["reads what the server stores", { ...sent, driver: "host", readOnly: true }, undefined, unanswered],
  ["acts on a private state", { ...sent, driver: "host", mode: "live" }, undefined, unanswered],
  ["was refused since time was over", { ...sent, input: undefined, timeRefusal: true }, undefined, unanswered],
])("tells of a call that %s whether it may have had an effect", (_, open, result, incomplete, uncertainEffect) => {
  const steps: Crafted[] = [["0/0", "leaf-open", open], ...(result ? [["0/0", "leaf-result", result] as const] : [])];
  const [invocation, ...others] = factsOf(steps, incomplete);
  const input = "input" in open && open.input ? { input: { captured: true, value: {} } } : {};
  const { name, driver } = { ...sent, ...open };
  const expected = { type: "invocation", path: "0/0", at: start, name, driver, ...input };
  expect(invocation).toEqual({ ...expected, ...(uncertainEffect && { uncertainEffect }) });
  expect(others.map(({ type }) => type)).toEqual(result ? ["close"] : []);
  expect(JSON.stringify(others)).not.toContain("private");
});

it("tells that a call may have had an effect though later steps were not read", () => {
  const calls = ["0/0", "0/1"].map((path): Crafted => [path, "leaf-open", sent]);
  expect(factsOf(calls, ["limit"])).toMatchObject([{ path: "0/0", uncertainEffect: true }, { path: "0/1" }]);
});

it("names the calls of a model only if each of them was made", () => {
  const callIds = (...ids: string[]) => {
    const asked = requests([first, { output: { response: response(ids.map(id => call(id))) } }]);
    const made = ["0/1", "0/2"].map((path): Crafted => [path, "leaf-open", sent]);
    return factsOf([...asked, ...made]).flatMap(fact => (fact.type === "invocation" ? [fact.callId] : []));
  };
  expect(callIds("a", "b")).toEqual(["a", "b"]);
  expect(callIds("a", "b", "c")).toEqual([undefined, undefined]);
});
