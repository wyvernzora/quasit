import { expect, it } from "vitest";

import {
  admittedAsking,
  askingProcess,
  charged,
  look,
  requestAt,
  submit,
} from "../../support/durable/asking-models.ts";
import {
  calls,
  deskOf,
  hostedDatabase,
  hostedOutput,
  outline,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import { modelServer, type Reply, sentinels, tokens } from "../../support/durable/model-server.ts";
import { columnsHolding } from "../../support/durable/traces.ts";

/** A run of the task by a host that stays, once it has ended. */
async function ended(replies: Reply[], { seen = "seen", key = true } = {}) {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ look: seen });
  const provider = await modelServer(...replies);
  const server = await askingProcess(stored, desk, provider, key ? {} : { models: { url: provider.url } });
  const { id } = await admittedAsking(stored, desk).then(async run => {
    await startRun(server, run);
    return run;
  });
  const output = await hostedOutput(server, id).catch(String);
  return { ...{ id, database, desk, server, output }, received: provider.received, connections: provider.connections };
}

it("a task that calls a tool and answers sends and is charged each of its requests once", async () => {
  const { id, database, desk, server, output, received } = await ended([look, submit()]);
  expect(output).toEqual({ done: true });
  expect(await outline(database, id)).toEqual([
    ...["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:ask", "4 5:5:0/0:answer"],
    ...["5 5:5:0/1:call", "6 5:5:0/1:result", "7 5:5:0/2:ask", "8 5:5:0/2:answer", "9 5:5:0:close"],
  ]);
  expect([received.length, calls(desk)]).toEqual([2, ["look"]]);
  expect(await charged(database)).toEqual([
    ["0 0", tokens],
    ["0 1", tokens],
  ]);
  const first = await requestAt(database, id, [3, "0/0"]);
  const second = await requestAt(database, id, [7, "0/2"]);
  const named = { provider: "anthropic", model: "claude-haiku-4-5", summary: false };
  const began = [
    { role: "system", content: expect.stringContaining("Look, then answer.") as string },
    { role: "user" },
  ];
  expect(first.ask).toMatchObject({ ...named, attempt: 0, head: { options: {} }, kept: 0, messages: began });
  expect(first.answer).toMatchObject({ status: "succeeded", requests: 1, usage: { totalTokens: tokens } });
  // Only what is new since then.
  expect(second.ask).toMatchObject({ attempt: 1, kept: 2, messages: [{ role: "assistant" }, { role: "toolResult" }] });
  expect(second.ask).not.toHaveProperty("head");
  for (const sentinel of [...sentinels, "sentinel-input"]) {
    expect(await columnsHolding(sentinel, database)).toEqual([]);
    expect(server.output()).not.toContain(sentinel);
  }
});

const overloaded = { status: 529, type: "overloaded_error" };

it.each<{ what: string; replies: Reply[]; ends: object[]; retry: string; spent: (number | null)[] }>([
  {
    what: "an answer that broke off",
    replies: ["breaks", submit()],
    ends: [{ output: { lost: true }, usage: { complete: false } }, { output: { response: {} } }],
    retry: "provider",
    spent: [null, tokens],
  },
  {
    what: "an error of the provider",
    replies: [overloaded, submit()],
    ends: [{ output: { failure: { category: "other", retryable: true } } }, { output: { response: {} } }],
    retry: "provider",
    spent: [null, tokens],
  },
  {
    what: "an error in an answer left open",
    replies: ["errs", submit()],
    ends: [{ output: { failure: { category: "other", retryable: true } } }, { output: { response: {} } }],
    retry: "provider",
    spent: [null, tokens],
  },
  {
    what: "an answer that its contract refuses",
    replies: [submit({ done: "no" }), submit()],
    ends: [{ output: { response: {} } }, { output: { response: {} } }],
    retry: "validation",
    spent: [tokens, tokens],
  },
])("after $what the task asks again in a request of its own", async ({ replies, ends, retry, spent }) => {
  const { id, database, server, output, received, connections } = await ended(replies);
  expect(output).toEqual({ done: true });
  expect(received).toHaveLength(2);
  // The first has let go of its own by then.
  expect(connections).toEqual([1, 1]);
  const recorded = [await requestAt(database, id, [3, "0/0"]), await requestAt(database, id, [5, "0/1"])] as const;
  expect(recorded.map(({ answer }) => answer)).toMatchObject(ends);
  expect(recorded[1].ask).toMatchObject({ attempt: 1, retry });
  expect(await charged(database)).toEqual(spent.map((used, attempt) => [`0 ${String(attempt)}`, used]));
  // Nothing of an answer that broke off comes back, and no text of the provider's is kept.
  const sent = JSON.stringify([received[1], recorded]);
  for (const sentinel of sentinels) {
    expect(sent).not.toContain(sentinel);
    expect(server.output()).not.toContain(sentinel);
  }
});

it("a conversation that was too long is summarized in a request of its own", async () => {
  const tooLong = { status: 400, type: "invalid_request_error", begins: "prompt is too long: 9 tokens > 8 maximum" };
  const replies = [look, look, tooLong, { says: "They looked." }, submit()];
  const { id, database, output, received } = await ended(replies, { seen: "seen ".repeat(20_000) });
  expect(output).toEqual({ done: true });
  expect(received).toHaveLength(5);
  const [overflow, summary, last] = await Promise.all(
    (
      [
        [11, "0/4"],
        [13, "0/5"],
        [15, "0/6"],
      ] as const
    ).map(place => requestAt(database, id, place)),
  );
  expect(overflow?.answer).toMatchObject({ output: { failure: { overflow: true } } });
  expect(summary?.ask).toMatchObject({ attempt: 3, summary: true, kept: 0, retry: "compaction" });
  expect(last?.ask).toMatchObject({ attempt: 4, summary: false, kept: 0 });
  expect(JSON.stringify(last?.ask.messages)).toContain("They looked.");
  expect(await charged(database)).toEqual(
    [tokens, tokens, null, tokens, tokens].map((used, n) => [`0 ${String(n)}`, used]),
  );
});

it("a request without credentials is not sent, costs nothing and has no answer", async () => {
  const { id, database, output, received } = await ended([submit()], { key: false });
  expect(output).toBe("Error: SafeFailure: provider");
  expect(await statusOf(database, id)).toBe("ERROR");
  const { answer } = await requestAt(database, id, [3, "0/0"]);
  expect(answer).toMatchObject({ status: "failed", error: "provider", requests: 0 });
  expect(answer).not.toHaveProperty("usage");
  expect(received).toEqual([]);
  expect(await charged(database)).toEqual([]);
  expect(await outline(database, id)).toHaveLength(6);
});
