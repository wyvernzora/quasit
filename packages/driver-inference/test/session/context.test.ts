import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call, getCurrentTools } from "@earendil-works/pi-ai";

import { SUBMIT } from "../../src/index.js";
import { config, outputSchema, setup, tool } from "../support/fixture.js";

test("explicit sessions retain context but remove the submission tool on the next plain prompt", async () => {
  const { runtime, provider } = await setup();
  const session = await runtime.createSession({ ...config, instructions: "Summarize orders." });
  const requests: string[] = [];
  provider.setResponses([
    message(call(SUBMIT, { count: 3 })),
    ctx => {
      requests.push(
        JSON.stringify(ctx.messages[0]),
        JSON.stringify(getCurrentTools(ctx.messages)),
        JSON.stringify(ctx.messages),
      );
      return message("final");
    },
  ]);
  await session.prompt({ prompt: "first question", outputSchema });
  expect(await session.prompt({ prompt: "second question" })).toMatchObject({
    type: "text",
    text: "final",
  });
  expect(requests[0]).toContain("Summarize orders.");
  expect(requests[0]).not.toContain("coding");
  expect(requests[1]).toBe("[]");
  expect(requests[2]).toContain("first question");
  await session.close();
});

test("compaction waits until the next prompt and restores only the current task loadout", async () => {
  const { runtime, provider } = await setup({}, 48000);
  const session = await runtime.createSession({ ...config, instructions: "Summarize orders." });
  const observed: string[] = [];
  const submit = () => message(call(SUBMIT, { count: 5 }));
  provider.setResponses([
    submit(),
    submit(),
    ctx => {
      observed.push(JSON.stringify(getCurrentTools(ctx.messages)));
      return message("Order summary marker");
    },
    ctx => {
      observed.push(JSON.stringify(ctx.messages[0]), JSON.stringify(ctx.messages));
      return message("finished");
    },
  ]);
  await session.prompt({ prompt: "first order", outputSchema });
  await session.prompt({ prompt: "data".repeat(47000), outputSchema });
  expect(provider.state.callCount).toBe(2);
  expect(await session.prompt({ prompt: "summarize" })).toMatchObject({ type: "text", text: "finished" });
  expect(observed[0]).toBe("[]");
  expect(observed[1]).toContain("Summarize orders.");
  expect(observed[1]).not.toMatch(/coding|submit_response|AGENTS.md/);
  expect(observed[2]).toContain("Order summary marker");
  expect(runtime.stats().retries.compaction).toBeGreaterThan(0);
  await session.close();
});

test("a stale submission on a plain turn rejects the mixed batch and requests a text answer", async () => {
  const { runtime, provider } = await setup();
  const execute = vi.fn(() => 0);
  const session = await runtime.createSession({ ...config, tools: [tool(execute)], maxCorrections: 0 });
  let feedback = "";
  provider.setResponses([
    message(call(SUBMIT, { count: 3 })),
    message([call(SUBMIT, { count: 4 }), call("lookup", {})]),
    ctx => {
      feedback = JSON.stringify(ctx.messages.at(-1));
      return message("final");
    },
  ]);
  await session.prompt({ prompt: "first", outputSchema });
  await expect(session.prompt({ prompt: "second" })).resolves.toMatchObject({ type: "text", text: "final" });
  expect(feedback).toContain("Answer in text");
  expect(feedback).not.toContain("Call submit_response alone");
  expect(execute).not.toHaveBeenCalled();
  await session.close();
});

test("editing a nested result cannot rewrite a retained conversation", async () => {
  const { runtime, provider } = await setup();
  const session = await runtime.createSession(config);
  let history = "";
  provider.setResponses([
    message(call(SUBMIT, { ticket: { status: "original" } })),
    ctx => {
      history = JSON.stringify(ctx.messages);
      return message("second");
    },
  ]);
  const result = await session.prompt({ prompt: "first", outputSchema: { type: "object" } });
  if (result.type !== "structured") {
    throw new Error("Expected a submission");
  }
  const ticket = result.output.ticket;
  if (!ticket || typeof ticket !== "object" || Array.isArray(ticket)) {
    throw new Error("Expected a ticket");
  }
  ticket.status = "mutated";
  await session.prompt({ prompt: "second" });
  expect(history).toContain("original");
  expect(history).not.toContain("mutated");
  await session.close();
});
