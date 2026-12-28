import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";
import { parseToolCallArguments } from "@earendil-works/pi-ai/utils/json-parse";

import { codes } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import { config, setup, tool } from "../support/fixture.js";

const invalid = ["", "   ", String.raw`{"message":"hello\q"}`, '{"message":"line\nbreak"}'];

test.each(invalid)("rejects malformed JSON before accepting a submission: %j", async raw => {
  const { runtime, provider } = await setup();
  const parsed = parseToolCallArguments(raw);
  provider.setResponses([message({ ...call(SUBMIT, {}), ...parsed })]);
  await expect(
    runtime.run({ ...config, prompt: "go", outputSchema: { type: "object" }, maxCorrections: 0 }),
  ).rejects.toMatchObject({ code: codes.structured });
  expect(provider.state.callCount).toBe(1);
});

test("only strictly parsed arguments reach host tools", async () => {
  const { runtime, provider } = await setup();
  const execute = vi.fn(() => 1);
  const batch = [...invalid, "{}"].map(raw => ({ ...call("lookup", {}), ...parseToolCallArguments(raw) }));
  provider.setResponses([message(batch), message("done")]);
  await runtime.run({ ...config, prompt: "go", tools: [tool(execute)] });
  expect(execute).toHaveBeenCalledExactlyOnceWith({}, expect.anything());
});
