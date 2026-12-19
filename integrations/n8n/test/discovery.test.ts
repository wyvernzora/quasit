import { expect, test, vi } from "vitest";

import { connect, type Client } from "@quasit/client";

import { Quasit } from "../src/index.js";

import { credential, data, editor } from "./fixture.js";

vi.mock(import("@quasit/client"), async original => ({ ...(await original()), connect: vi.fn() }));

const {
  credentialTest: { testConnection },
  loadOptions,
} = new Quasit().methods;

function directory() {
  const client = {
    listWorkers: vi.fn<Client["listWorkers"]>().mockResolvedValue([]),
    listModels: vi.fn<Client["listModels"]>().mockResolvedValue([]),
    close: vi.fn(),
    describeWorker: vi.fn(),
    createSession: vi.fn(),
    run: vi.fn(),
  } satisfies Client;
  vi.mocked(connect).mockReset().mockResolvedValue(client);
  return client;
}

test("empty discovery authenticates but never invents a target", async () => {
  const client = directory();
  await expect(testConnection(credential(data))).resolves.toEqual({
    status: "OK",
    message: "Connected. No workers are available.",
  });
  await expect(loadOptions.getWorkers.call(editor(data))).resolves.toEqual([]);
  await expect(loadOptions.getModels.call(editor(data, { worker: "empty" }))).resolves.toEqual([]);
  expect(client.listWorkers).toHaveBeenCalledTimes(2);
  expect(client.close).toHaveBeenCalledTimes(3);
  expect(client.createSession).not.toHaveBeenCalled();
  expect(client.run).not.toHaveBeenCalled();
});

test("blank upstream fields prevent dependent requests", async () => {
  directory();
  await expect(loadOptions.getModels.call(editor(data))).resolves.toEqual([]);
  await expect(loadOptions.getReasoningEfforts.call(editor(data, { worker: "", model: "stale" }))).resolves.toEqual([]);
  await expect(loadOptions.getReasoningEfforts.call(editor(data, { worker: "general", model: "" }))).resolves.toEqual(
    [],
  );
  expect(connect).not.toHaveBeenCalled();
});

test("refreshes reasoning across workers, model changes and stale selections", async () => {
  const client = directory();
  client.listModels.mockImplementation(worker =>
    Promise.resolve(
      worker === "a"
        ? [
            { id: "shared", reasoningEfforts: ["low", "high"] },
            { id: "other", reasoningEfforts: [] },
          ]
        : [{ id: "shared", reasoningEfforts: ["off"] }],
    ),
  );
  const parameters = { worker: "a", model: "shared", reasoningEffort: "high" };
  const ctx = editor(data, parameters);
  const levels = async () => (await loadOptions.getReasoningEfforts.call(ctx)).map(option => option.value);
  await expect(levels()).resolves.toEqual(["", "low", "high"]);
  parameters.worker = "b";
  await expect(levels()).resolves.toEqual(["", "off"]);
  parameters.model = "other";
  await expect(levels()).rejects.toThrow("Model unavailable");
  parameters.worker = "a";
  await expect(levels()).resolves.toEqual([""]);
  expect(client.close).toHaveBeenCalledTimes(4);
  expect(client.createSession).not.toHaveBeenCalled();
  expect(client.run).not.toHaveBeenCalled();
});

test("discovery closes failed queries and suppresses remote diagnostics", async () => {
  const client = directory();
  const failure = new Error("private-bearer");
  client.listWorkers.mockRejectedValue(failure);
  client.listModels.mockRejectedValue(failure);
  const tested = await testConnection(credential(data));
  expect(tested.status).toBe("Error");
  expect(tested.message).not.toContain(data.token);
  await expect(loadOptions.getModels.call(editor(data, { worker: "a" }))).rejects.toThrow(/^Quasit discovery failed/);
  expect(client.close).toHaveBeenCalledTimes(2);
  expect(client.run).not.toHaveBeenCalled();
  expect(client.createSession).not.toHaveBeenCalled();
});

test("passes only SDK settings and ignores hidden TLS fields on plaintext connections", async () => {
  directory();
  const fields = {
    ...data,
    token: " exact ",
    ca: "private-ca",
    servername: "worker.test",
    providerKey: "private-provider",
  };
  await testConnection(credential(fields));
  expect(connect).toHaveBeenLastCalledWith({ host: data.host, port: data.port, token: " exact " });
  await testConnection(credential({ ...fields, tls: true }));
  expect(connect).toHaveBeenLastCalledWith({
    ...data,
    token: " exact ",
    tls: { ca: fields.ca, servername: fields.servername },
  });
  await testConnection(credential({ ...data, tls: true }));
  expect(connect).toHaveBeenLastCalledWith({ ...data, tls: {} });
});
