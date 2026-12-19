import { expect, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes, connect } from "@quasit/client";
import { SUBMIT } from "@quasit/protocol";

import { config, outputSchema, setup, token, tool } from "./fixture.js";
import { scriptUsage } from "./script-usage.js";

async function scrape(port: number | undefined) {
  const response = await fetch("http://127.0.0.1:" + String(port) + "/metrics");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/plain; version=0.0.4");
  const body = await response.text();
  expect(body).not.toContain(token);
  expect(body).not.toMatch(/private-|faux|lookup/);
  return body;
}

test("scrapes live capacity, usage, corrections and latency without exposing session data", async () => {
  const { server, client, provider, pi } = await setup({ metrics: { port: 0 }, maxSessions: 1 });
  const read = () => scrape(server.metricsPort);
  const before = await read();
  expect(before).toContain("# TYPE quasit_active_sessions gauge\nquasit_active_sessions 0\n");
  expect(before).toContain("# TYPE quasit_prompts_total counter");
  expect(before).toContain("# TYPE quasit_prompt_duration_seconds histogram");
  expect(before).toContain("quasit_last_successful_prompt_timestamp_seconds 0\n");
  expect(before).toContain('quasit_prompt_duration_seconds_count{outcome="success"} 0\n');

  const usage = { input: 2, output: 5, cacheRead: 3, cacheWrite: 1, totalTokens: 11 };
  scriptUsage(pi, usage, usage, usage);
  provider.setResponses([
    message(call("lookup", { payload: "private-argument" })),
    message(call(SUBMIT, {})),
    message(call(SUBMIT, { count: 1 })),
  ]);
  let during = "";
  const lookup = tool(async () => {
    during = await read();
    await expect(client.createSession(config)).rejects.toMatchObject({ code: codes.busy });
    return "private-result";
  });
  const result = await client.run({ ...config, prompt: "private-prompt", tools: [lookup], outputSchema });
  expect(during).toContain("quasit_active_sessions 1\n");
  expect(during).toContain('quasit_prompts_total{outcome="success"} 0\n');
  expect(during).toContain("quasit_input_tokens_total 6\n");
  expect(result.usage?.totalTokens).toBe(33);
  const after = await read();
  expect(after).toContain("quasit_active_sessions 0\n");
  expect(after).toContain("quasit_capacity_rejections_total 1\n");
  expect(after).toContain("quasit_input_tokens_total 18\n");
  expect(after).toContain("quasit_output_tokens_total 15\n");
  expect(after).toContain('quasit_retries_total{reason="validation"} 1\n');
  expect(after).toContain('quasit_prompts_total{outcome="success"} 1\n');
  expect(after).toContain('quasit_prompt_duration_seconds_bucket{le="+Inf",outcome="success"} 1\n');
  expect(after).toContain('quasit_prompt_duration_seconds_count{outcome="success"} 1\n');
  expect(after).toMatch(/quasit_last_successful_prompt_timestamp_seconds [1-9]/);
  expect(await read()).toBe(after);
});

test("worker authentication, provider sign-in and unrelated provider failures are distinct", async () => {
  const { server, client, provider } = await setup({ metrics: { port: 0 } });
  const read = () => scrape(server.metricsPort);
  await expect(connect({ port: server.port, token: "private-wrong" })).rejects.toMatchObject({
    code: codes.unauthorized,
  });
  let during = "";
  const failed = (errorMessage: string) => message("", { stopReason: "error", errorMessage });
  provider.setResponses([
    async () => {
      during = await read();
      return failed("400 Invalid schema for function 'authentication_error': private-error");
    },
    async (_, options, _state, model) => {
      await options?.onResponse?.({ status: 401, headers: {} }, model);
      await options?.onResponse?.({ status: 401, headers: {} }, model);
      return failed("private-key");
    },
    failed("OAuth refresh failed for private-provider"),
  ]);
  const run = () =>
    expect(client.run({ ...config, prompt: "private-task" })).rejects.toMatchObject({ code: codes.provider });
  await run();
  expect(during).toContain("quasit_active_sessions 1\n");
  const before = await read();
  expect(before).toContain("quasit_worker_auth_failures_total 1\n");
  expect(before).toContain("quasit_provider_auth_failures_total 0\n");
  expect(before).toContain("quasit_last_provider_auth_failure_timestamp_seconds 0\n");
  await run();
  expect(await read()).toContain("quasit_provider_auth_failures_total 1\n");
  await run();
  const after = await read();
  expect(after).toContain("quasit_provider_auth_failures_total 2\n");
  expect(after).toContain("quasit_worker_auth_failures_total 1\n");
  expect(after).toMatch(/quasit_last_provider_auth_failure_timestamp_seconds [1-9]/);
  expect(after).toContain("quasit_last_successful_prompt_timestamp_seconds 0\n");
  expect(after).toContain('quasit_prompts_total{outcome="error"} 3\n');
  expect(after).toContain('quasit_prompt_duration_seconds_count{outcome="error"} 3\n');
  expect(after).toContain("quasit_active_sessions 0\n");
});

test("a credential store read failure reaches the scrape before any inference", async () => {
  const { server, client, provider, credentials } = await setup({ metrics: { port: 0 } });
  const session = await client.createSession(config);
  const read = vi.spyOn(credentials, "read").mockRejectedValue(new Error("private-store"));
  await expect(session.prompt({ prompt: "go" })).rejects.toMatchObject({ code: codes.provider });
  expect(read).toHaveBeenCalled();
  expect(provider.state.callCount).toBe(0);
  const after = await scrape(server.metricsPort);
  expect(after).toContain("quasit_provider_auth_failures_total 1\n");
  expect(after).toMatch(/quasit_last_provider_auth_failure_timestamp_seconds [1-9]/);
  expect(after).toContain("quasit_worker_auth_failures_total 0\n");
});

test("partial token counts reach metrics independently without inventing progress values", async () => {
  const { server, client, provider, pi } = await setup({ metrics: { port: 0 } });
  scriptUsage(pi, { output: 4 }, { input: 7, output: 2 }, { cacheRead: 3, cacheWrite: 1 }, {});
  provider.setResponses([message("one"), message("two"), message("three"), message("four")]);
  const updates = vi.fn();
  for (const [input, output] of [
    [0, 4],
    [7, 6],
    [11, 6],
    [11, 6],
  ]) {
    await client.run({ ...config, prompt: "go", onUpdate: updates });
    const after = await scrape(server.metricsPort);
    expect(after).toContain("quasit_input_tokens_total " + String(input) + "\n");
    expect(after).toContain("quasit_output_tokens_total " + String(output) + "\n");
  }
  expect(updates).not.toHaveBeenCalledWith(expect.objectContaining({ type: "usage" }));
});

test.each([1, 41])("counts usage once when a 40-byte answer exceeds a %i-byte limit", async maxOutputBytes => {
  const { server, client, provider, pi } = await setup({ metrics: { port: 0 } });
  // One byte fails on a streaming delta. 41 bytes fails only on the serialized final message.
  scriptUsage(pi, { input: 8, cacheRead: 1, cacheWrite: 2, output: 10, totalTokens: 21 });
  provider.setResponses([message("x".repeat(40))]);
  await expect(client.run({ ...config, prompt: "go", maxOutputBytes })).rejects.toMatchObject({ code: codes.limit });
  const after = await scrape(server.metricsPort);
  expect(after).toContain("quasit_input_tokens_total 11\n");
  expect(after).toContain("quasit_output_tokens_total 10\n");
  expect(after).toContain('quasit_prompts_total{outcome="error"} 1\n');
  expect(after).toContain("quasit_active_sessions 0\n");
  expect(provider.state.callCount).toBe(1);
});
