/**
 * Requests on a saved workspace, each with the state it is `given` and the response `expected`, as sent on the wire.
 * Together they tell one history: Draft d41 is reviewed, two saves make d42 and d43, then the review of d41 is
 * published as a44. They hold no permission and run nothing.
 *
 * A request ID is the window that the server gave with a read, then a nonce that the client makes for each command. A
 * retry repeats both. The `state` of a response is that of the command, and the one in a `check` is that of the check.
 */

/** When every example happens, in epoch milliseconds. A test of a handler sets its clock to it. */
export const observedAt = 1_800_000_000_000;

const installation = { installationId: "i1", restoreEpoch: "1" } as const;

// A save advances `draftSeq`, a publication `codeSeq`, a label `labelSeq`, and each of them `visibleSeq`.
const reviewed = {
  ...installation,
  draftId: "d41",
  liveId: "a40",
  draftSeq: "41",
  codeSeq: "41",
  labelSeq: "0",
  visibleSeq: "41",
} as const;
const savedOnce = { ...reviewed, draftId: "d42", draftSeq: "42", visibleSeq: "42" } as const;
/** The second save created a task, and so gave it a name. */
const savedTwice = { ...reviewed, draftId: "d43", draftSeq: "43", labelSeq: "1", visibleSeq: "44" } as const;
const published = { ...savedTwice, liveId: "a44", codeSeq: "42", visibleSeq: "45" } as const;
const publishedAgain = {
  ...published,
  draftId: "d45",
  liveId: "a46",
  draftSeq: "44",
  codeSeq: "43",
  visibleSeq: "47",
} as const;

/** What the sender of a save saw. A later `draftSeq` alone refuses nothing, a later `codeSeq` is a missed publication. */
const observedAtReview = { draftSeq: "41", codeSeq: "41" } as const;

const givesText = '{ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }';

/** What a task says of itself, each as text. Nothing is made up for a task that leaves one empty. */
const contract = {
  driver: "typescript",
  options: "{}",
  inputSchemaText: '{ "type": "object" }',
  outputSchemaText: givesText,
  limitsText: "{}",
} as const;

const greet = {
  ...contract,
  taskId: "t1",
  versionId: "tv1",
  description: "Says hello.\r\n",
  source: 'export default () => ({ text: "hahaha, hello" });\r\n',
} as const;
const shout = {
  ...contract,
  taskId: "t2",
  versionId: "tv2",
  description: "Greets loudly.",
  source: "export default async (_, { tools }) => ({ text: (await tools.greet({})).text.toUpperCase() });\n",
} as const;
const count = {
  ...contract,
  taskId: "t3",
  versionId: "tv3",
  description: "Counts to three.",
  source: "export default () => ({ count: 3 });\n",
  outputSchemaText: '{ "type": "object", "properties": { "count": { "type": "integer" } } }',
} as const;
const greetSaved = {
  ...greet,
  versionId: "tv42",
  source: 'export default () => ({ greeting: "$& hello" });\r\n',
  outputSchemaText: givesText.replaceAll("text", "greeting"),
} as const;
/** As whoever creates it chose it. */
const farewellId = "7a7f1c0e-9d53-4c11-8a57-1f0c6f1f8b04";
const farewell = {
  ...contract,
  taskId: farewellId,
  versionId: "tv43",
  description: "Says goodbye.",
  source: "export default () => ({ text: 'bye' });\n",
  limitsText: '{ "maxToolCalls": 0 }',
} as const;

/** Text, because parsed JSON puts "2" before "10" and is written again without the sign of the zero. */
const inputText = String.raw`{ "zone": -0, "note": "one\r\ntwo", "10": "later", "2": "sooner" }`;

const greetCase = {
  caseId: "c1",
  versionId: "cv1",
  taskId: "t1",
  name: "signed zero",
  inputText,
  expectedOutputText: null,
  fixtures: [],
} as const;

/** Its output is compared with these bytes, and two answers stand in for `greet`: one for this input, one for any. */
const expectedOutputText = '{ "text": "bye" }\r\n';
const recorded = { kind: "recorded", inputText: '{ "2": -0 }', outputText: '{ "greeting": "once" }' } as const;
const mock = { kind: "mock", outputText: '{ "greeting": "always" }' } as const;
const toGreet = { target: { kind: "task", id: "t1" } } as const;
const farewellCase = {
  caseId: "c4",
  versionId: "cv43",
  taskId: farewellId,
  name: "signed zero",
  inputText,
  expectedOutputText,
  fixtures: [
    { ...recorded, ...toGreet },
    { ...mock, ...toGreet },
  ],
} as const;

/** The subject is a task or a case with the field that has the mistake, or the workspace where neither applies. */
const shoutBroken = {
  subject: { kind: "task", taskId: "t2", field: "source" },
  line: 1,
  column: 73,
  code: "TS2339",
  message: "Property 'text' does not exist on type '{ greeting: string; }'.",
} as const;

export const coherentRead = {
  given: { heads: reviewed, tasks: [greet, shout, count], cases: [greetCase] },
  request: { taskIds: ["t1"], caseIds: ["c1"] },
  expected: {
    heads: reviewed,
    requestWindow: "w41",
    tasks: [greet],
    cases: [greetCase],
  },
} as const;

/** The replacement holds `$&`, which stays as it is written. */
export const saveBreakingCaller = {
  given: coherentRead.given,
  request: {
    ...installation,
    requestId: "w41.n1",
    ...observedAtReview,
    versions: [{ taskId: "t1", versionId: "tv1" }],
    edits: [
      { op: "replace", taskId: "t1", oldText: 'text: "hahaha, hello"', newText: 'greeting: "$& hello"' },
      { op: "editTask", taskId: "t1", outputSchemaText: greetSaved.outputSchemaText },
    ],
  },
  expected: {
    state: "completed",
    requestId: "w41.n1",
    actor: "fake-author",
    result: { draftId: "d42", tasks: [greetSaved], cases: [] },
    heads: savedOnce,
    check: {
      snapshotId: "d42",
      contextId: "x1",
      scope: { kind: "changed", taskIds: ["t1", "t2"] },
      state: "failed",
      diagnostics: [shoutBroken],
    },
  },
} as const;

/** The check passes for what was saved, while a task outside its scope is still broken. */
export const saveBesideUnrelatedError = {
  given: {
    heads: savedOnce,
    tasks: [greetSaved, shout, count],
    cases: [greetCase],
    diagnostics: [shoutBroken],
  },
  request: {
    ...installation,
    requestId: "w42.n2",
    draftSeq: "42",
    codeSeq: "41",
    versions: [],
    edits: [
      {
        op: "createTask",
        taskId: farewell.taskId,
        name: "farewell",
        driver: farewell.driver,
        source: farewell.source,
        options: farewell.options,
        description: farewell.description,
        inputSchemaText: farewell.inputSchemaText,
        outputSchemaText: farewell.outputSchemaText,
        limitsText: farewell.limitsText,
      },
      {
        op: "createCase",
        taskId: farewell.taskId,
        name: "signed zero",
        inputText,
        expectedOutputText,
        fixtures: [
          { ...recorded, ...toGreet },
          { ...mock, ...toGreet },
        ],
      },
    ],
  },
  expected: {
    state: "completed",
    requestId: "w42.n2",
    actor: "fake-author",
    result: { draftId: "d43", tasks: [farewell], cases: [farewellCase] },
    heads: savedTwice,
    check: {
      snapshotId: "d43",
      contextId: "x1",
      scope: { kind: "changed", taskIds: [farewellId] },
      state: "passed",
      diagnostics: [],
    },
  },
} as const;

/** One of its edits would apply, but the other was written from a version of t1 that is no longer in the Draft. */
export const staleRead = {
  given: { heads: savedOnce, tasks: [greetSaved, shout, count] },
  request: {
    ...installation,
    requestId: "w41.n3",
    ...observedAtReview,
    versions: [
      { taskId: "t2", versionId: "tv2" },
      { taskId: "t1", versionId: "tv1" },
    ],
    edits: [
      { op: "replace", taskId: "t2", oldText: ".toUpperCase()", newText: ".toLowerCase()" },
      { op: "renameTask", taskId: "t1", name: "hello" },
    ],
  },
  expected: {
    code: "conflict",
    requestId: "w41.n3",
    failed: { precondition: "version", taskId: "t1", expected: "tv1", actual: "tv42" },
    heads: savedOnce,
  },
} as const;

/** The first edit would apply alone. The second one decides, so neither does. */
const refusedReplacement = (requestId: string, oldText: string, matches: number) => ({
  given: { heads: reviewed, tasks: [greet, shout, count] },
  request: {
    ...installation,
    requestId,
    ...observedAtReview,
    versions: [
      { taskId: "t3", versionId: "tv3" },
      { taskId: "t1", versionId: "tv1" },
    ],
    edits: [
      { op: "replace", taskId: "t3", oldText: "3", newText: "4" },
      { op: "replace", taskId: "t1", oldText, newText: "bye" },
    ],
  },
  expected: {
    code: "conflict",
    requestId,
    failed: { precondition: "oneMatch", taskId: "t1", edit: 1, matches },
    heads: reviewed,
  },
});

export const noMatch = refusedReplacement("w41.n4", "goodbye", 0);
export const overlappingMatches = refusedReplacement("w41.n5", "haha", 2);

export const selectedCase = {
  given: { heads: savedTwice, tasks: [greetSaved, shout, count, farewell], cases: [greetCase, farewellCase] },
  request: {
    snapshotId: "d43",
    contextId: "x1",
    test: { taskId: farewellId, taskVersionId: "tv43", caseId: "c4", caseVersionId: "cv43" },
  },
  expected: {
    check: {
      snapshotId: "d43",
      contextId: "x1",
      scope: { kind: "test", taskId: farewellId, taskVersionId: "tv43", caseId: "c4", caseVersionId: "cv43" },
      state: "passed",
      diagnostics: [],
    },
  },
} as const;

const candidate = { snapshotId: "d41", contextId: "x1", liveId: "a40" } as const;

/**
 * The review is of d41, and the Draft has moved on to d43 without a change to `t3`. The server takes the
 * candidate from the review that `reviewId` names. The one in the request is only a precondition, which must equal the
 * review's, and selects nothing.
 */
export const publish = {
  given: {
    heads: savedTwice,
    review: {
      reviewId: "v41",
      reviewer: "fake-reviewer",
      candidate,
      changedTaskIds: ["t3"],
      check: { snapshotId: "d41", contextId: "x1", scope: { kind: "full" }, state: "passed", diagnostics: [] },
      expiresAt: observedAt + 3_600_000,
    },
  },
  request: { ...installation, requestId: "w43.n6", reviewId: "v41", candidate },
  expected: {
    state: "completed",
    requestId: "w43.n6",
    actor: "fake-publisher",
    result: { reviewId: "v41", snapshotId: "d41", liveId: "a44", visibleSeq: "45" },
    heads: published,
  },
} as const;

/** The same request again, after d45 went live as a46. */
export const publishRetry = {
  given: { heads: publishedAgain, receipt: publish.expected },
  request: publish.request,
  expected: { ...publish.expected, heads: publishedAgain },
} as const;

export const receiptRecovery = {
  given: publishRetry.given,
  request: { requestId: "w43.n6" },
  expected: publishRetry.expected,
} as const;

/** The client asks again for w43.n6. It never sends the command under a new ID. */
export const pendingReceipt = {
  given: { heads: savedTwice, pending: publish.request },
  request: { requestId: "w43.n6" },
  expected: { state: "pending", requestId: "w43.n6", heads: savedTwice },
} as const;
