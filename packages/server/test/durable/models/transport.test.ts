import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { setImmediate } from "node:timers/promises";
import { zstdDecompressSync } from "node:zlib";

import { expect, it, onTestFinished, vi } from "vitest";

import { requestSender } from "@quasit/connections";
import { codes, createEngine, inMemoryCatalog, type JsonObject, QuasitError, type TaskDriver } from "@quasit/core";
import { createInferenceDriver, type InferenceInvocation, type ModelRecorder } from "@quasit/driver-inference";

import { guardedTransport, type RequestGate } from "../../../dist/durable/models/transport.js";

const open = { type: "object" };
const task = {
  revision: "r1",
  artifact: { version: 1, payload: { instructions: "Answer.", model: "openai-codex/gpt-6-astra" } },
  manifest: { name: "jobs/root", description: "Asks", driver: "inference", input: open, output: open },
};
const answer = { done: true };

const event = (data: object) => `data: ${JSON.stringify(data)}\n\n`;
const item = {
  ...{ type: "function_call", name: "submit_response", id: "fc_1", call_id: "call_1" },
  arguments: JSON.stringify(answer),
};
const completed = [
  event({ type: "response.output_item.done", output_index: 0, item }),
  event({ type: "response.completed", response: { id: "resp_1", status: "completed", output: [item] } }),
].join("");
const failed = event({
  type: "response.failed",
  response: { id: "resp_1", status: "failed", error: { code: "server_error", message: "overloaded: sentinel" } },
});

const replies = {
  whole: (response: ServerResponse) => response.end(completed),
  // What comes of the body is left to the test.
  begun: (response: ServerResponse) => {
    response.flushHeaders();
  },
  // Its headers were not sent yet.
  silent: () => undefined,
  // It stays open, so that whoever reads it ends it.
  failed: (response: ServerResponse) => response.write(failed),
  broken: (response: ServerResponse) =>
    response.write(event({ type: "response.created", response: { id: "resp_1" } }), () => {
      response.destroy();
    }),
};

/** A server on loopback that gives these answers in turn. */
async function serving(...given: (keyof typeof replies)[]) {
  const received: Buffer[] = [];
  const responses: ServerResponse[] = [];
  const server = createServer((request, response) => {
    void buffer(request).then(body => {
      received.push(body);
      responses.push(response);
      response.writeHead(200, { "content-type": "text/event-stream" });
      replies[given[received.length - 1] ?? "whole"](response);
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, received, responses };
}

/** Pi's driver with a credential for Codex that lasts. */
async function codexDriver() {
  const root = await mkdtemp(join(tmpdir(), "quasit-codex-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "fake-account" } };
  const access = `fake.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.fake`;
  const oauth = { type: "oauth", accountId: "fake-account", access, refresh: "fake", expires: Date.now() + 3_600_000 };
  const authPath = join(root, "auth.json");
  await writeFile(authPath, JSON.stringify({ "openai-codex": oauth }), { mode: 0o600 });
  return createInferenceDriver({ authPath });
}

const passing = { check: () => Promise.resolve(), handOff: () => undefined };

const gateOf = (signal: AbortSignal, given: Partial<RequestGate> = {}): RequestGate => ({
  ...{ signal, ...passing, refused: () => Promise.reject(new Error("Not sent")) },
  ...given,
});

/** What the task came to, and each answer that was to be recorded. Whatever is sent otherwise fails. */
async function asked(url: string, given: Partial<RequestGate>) {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("A request passed by the guard")));
  const driver = await codexDriver();
  const sender = requestSender();
  const answers: JsonObject[] = [];
  const toServer: typeof sender.send = ({ pathname }, ...rest) => sender.send(new URL(pathname, url), ...rest);
  const recorderFor = (signal: AbortSignal): ModelRecorder => ({
    bounds: { maxDeltaBytes: 100_000, maxResponseBytes: 100_000 },
    record: async (_, send) => {
      const recorded = await send({ transport: guardedTransport({ send: toServer }, gateOf(signal, given)) });
      answers.push(recorded);
      return recorded;
    },
  });
  const inference: TaskDriver = {
    ...driver,
    open: (artifact, contract, invocation) => {
      const recorded: InferenceInvocation = { ...invocation, recorder: recorderFor(invocation.signal) };
      return driver.open(artifact, contract, recorded);
    },
  };
  const engine = createEngine({ tasks: inMemoryCatalog([task]), drivers: { inference } });
  onTestFinished(async () => {
    vi.unstubAllGlobals();
    await engine.close();
    await sender.close();
  });
  const outcome = await engine.invoke("jobs/root", {}).then(
    ({ output }) => output,
    (error: unknown) => error,
  );
  return { outcome, answers };
}

const whole = { response: { stopReason: "toolUse" } };

it.each([
  { what: "a whole answer", given: ["whole"] as const, answers: [whole] },
  { what: "an answer that broke off", given: ["broken", "whole"] as const, answers: [{ lost: true }, whole] },
  {
    what: "an error in an answer",
    given: ["failed", "whole"] as const,
    answers: [{ failure: { category: "other", retryable: true } }, whole],
  },
])("$what of Codex is told for what it is", async ({ given, answers }) => {
  const { url, received } = await serving(...given);
  const got = await asked(url, {});
  expect(got.outcome).toEqual(answer);
  expect(got.answers).toMatchObject(answers);
  expect(JSON.stringify(got.answers)).not.toContain("sentinel");
  // Codex compresses what it sends, and no text has those bytes.
  const bodies = received.map(body => JSON.parse(zstdDecompressSync(body).toString()) as { model: string });
  expect(bodies.map(({ model }) => model)).toEqual(given.map(() => "gpt-6-astra"));
});

it.each(["check", "handOff"] as const)("a request of Codex that is refused at its %s is not sent", async point => {
  const { url, received } = await serving();
  const refusal = new QuasitError(codes.lease_lost, "Leases were lost");
  const refuse = {
    check: { check: () => Promise.reject(refusal) },
    handOff: {
      handOff: () => {
        throw refusal;
      },
    },
  };
  const { outcome, answers } = await asked(url, refuse[point]);
  expect(outcome).toMatchObject({ code: codes.lease_lost });
  expect(answers).toEqual([]);
  expect(received).toEqual([]);
});

it("an attempt sends once, and says so if its server was not reached", async () => {
  const sender = requestSender();
  onTestFinished(() => sender.close());
  const { signal } = new AbortController();
  const { url, received } = await serving();
  const transport = guardedTransport(sender, gateOf(signal));
  expect(transport.end()).toBe("unasked");
  await (await transport.fetch(url)).text();
  await expect(transport.fetch(url)).rejects.toThrow("An attempt sends one request");
  expect([transport.end(), received.length]).toEqual(["answered", 1]);
  const unreached = guardedTransport(sender, gateOf(signal));
  // Nothing listens there.
  await expect(unreached.fetch("http://127.0.0.1:1")).rejects.toThrow("Not sent");
  expect(unreached.end()).toBe("unsent");
});

it("an answer that its own reader ends is not lost", async () => {
  const sender = requestSender();
  onTestFinished(() => sender.close());
  const { url } = await serving("failed");
  const transport = guardedTransport(sender, gateOf(new AbortController().signal));
  const reader = new AbortController();
  const reading = (await transport.fetch(url, { signal: reader.signal })).text();
  reader.abort();
  await expect(reading).rejects.toThrow("aborted");
  expect(transport.end()).toBe("answered");
});

it("an answer that is silent for five minutes while it is read is lost, however long it took until then", async () => {
  const sender = requestSender();
  const { url, responses } = await serving("begun");
  const transport = guardedTransport(sender, gateOf(new AbortController().signal));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(async () => {
    vi.useRealTimers();
    await sender.close();
  });
  const reader = (await transport.fetch(url)).body?.getReader();
  for (const piece of ["a", "b"]) {
    const read = reader?.read();
    await vi.advanceTimersByTimeAsync(299_000);
    responses[0]?.write(piece);
    expect(Buffer.from((await read)?.value ?? []).toString()).toBe(piece);
    // Nobody reads now.
    await vi.advanceTimersByTimeAsync(400_000);
  }
  const ended = Promise.all(responses.map(response => once(response, "close")));
  const told = reader?.read().catch(String);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(await Promise.race([told, setImmediate("It waits")])).toBe("Error: The answer timed out");
  expect(transport.end()).toBe("lost");
  await ended;
});

it("a request that gets no answer for five minutes after it was sent is lost", async () => {
  const sender = requestSender();
  const { url, responses } = await serving("silent");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(async () => {
    vi.useRealTimers();
    await sender.close();
  });
  const ready = Promise.withResolvers<undefined>();
  const check = () => ready.promise;
  const transport = guardedTransport(sender, gateOf(new AbortController().signal, { check }));
  const told = transport.fetch(url).catch(String);
  await setImmediate();
  // It was not sent yet.
  await vi.advanceTimersByTimeAsync(5000);
  ready.resolve(undefined);
  await vi.waitUntil(() => responses.length > 0);
  await vi.advanceTimersByTimeAsync(299_000);
  expect(await Promise.race([told, setImmediate("It waits")])).toBe("It waits");
  const ended = Promise.all(responses.map(response => once(response, "close")));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await Promise.race([told, setImmediate("It waits")])).toBe("UnansweredError: The answer timed out");
  expect(transport.end()).toBe("lost");
  await ended;
});
