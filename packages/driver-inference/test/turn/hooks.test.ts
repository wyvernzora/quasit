import { expect, onTestFinished, test, vi } from "vitest";
import { fauxProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { createAgentSession, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import { createBudget } from "../../src/turn/budget.js";
import { installHooks } from "../../src/turn/hooks/install.js";
import { sessionRequests } from "../../src/provider/requests.js";
import { resources } from "../../src/pi/resources.js";
import { createTools } from "../../src/turn/tools/loadout.js";
import type { Turn } from "../../src/driver/runtime.js";
import { config } from "../support/fixture.js";

async function fixture() {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(fauxProvider().provider);
  const requests = sessionRequests(runtime);
  const model = runtime.getModel("faux", "faux-1");
  if (!model) {
    throw new Error("Missing faux model");
  }
  const { session } = await createAgentSession({
    modelRuntime: requests.modelRuntime,
    model,
    noTools: "builtin",
    tools: [],
    sessionManager: SessionManager.inMemory(),
    settingsManager: SettingsManager.inMemory(),
    resourceLoader: resources("test"),
  });
  onTestFinished(() => {
    session.dispose();
  });
  const controller = new AbortController();
  const turn: Turn = {
    prompt: "test",
    signal: controller.signal,
    update: vi.fn(),
    checkDeadline: vi.fn(),
    call: vi.fn(),
  };
  const abort = vi.fn();
  const budget = createBudget(
    {
      timeoutMs: 1000,
      maxTurns: 1,
      maxToolCalls: 1,
      maxCorrections: 0,
      maxOutputBytes: 1024,
    },
    turn.update,
    abort,
  );
  const tools = createTools({
    options: { ...config, tools: [] },
    validators: new Map(),
    turn,
    budget,
    finish: vi.fn(),
  });
  const install = () =>
    installHooks({ session, requests, turn, budget, loadout: tools, instructions: "current" }).cleanup;
  return { session, install, turn, abort, budget, controller };
}

test("Pi transforms context before Quasit replaces the system message and restores both hooks", async () => {
  const {
    session: { agent },
    install,
    turn,
  } = await fixture();
  const previous = agent.prepareRequest;
  const transform = vi.fn<NonNullable<typeof agent.transformContext>>(() =>
    Promise.resolve([
      { role: "system", content: "old", timestamp: 1 },
      { role: "user", content: "projected", timestamp: 2 },
    ]),
  );
  agent.transformContext = transform;
  const restore = install();
  const messages = await agent.transformContext([], turn.signal);
  expect(transform).toHaveBeenCalledWith([], turn.signal);
  expect(messages.map(m => m.role)).toEqual(["system", "user"]);
  expect(messages[0]).toMatchObject({ content: "current" });
  expect(messages[1]).toMatchObject({ content: "projected" });
  restore();
  expect(agent.transformContext).toBe(transform);
  expect(agent.prepareRequest).toBe(previous);
  delete agent.transformContext;
  delete agent.prepareRequest;
  install()();
  expect(agent.prepareRequest).toBeUndefined();
  expect(agent.transformContext).toBeUndefined();
});

test.each(["deadline", "turns", "cancelled"])(
  "compaction handles %s without throwing from Pi's listener",
  async reason => {
    const { session, install, turn, abort, budget, controller } = await fixture();
    const subscribe = vi.spyOn(session, "subscribe");
    const restore = install();
    const notify = subscribe.mock.calls[0]?.[0];
    if (!notify) {
      throw new Error("Missing session listener");
    }
    if (reason === "deadline") {
      turn.checkDeadline = () => {
        throw new QuasitError(codes.timeout, "expired");
      };
    }
    if (reason === "turns") {
      budget.beginRequest();
    }
    if (reason === "cancelled") {
      controller.abort();
    }
    const start = () => {
      notify({ type: "compaction_start", reason: "threshold" });
    };
    expect(start).not.toThrow();
    expect(start).not.toThrow();
    expect(turn.update).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledTimes(reason === "cancelled" ? 0 : 1);
    if (reason !== "cancelled") {
      expect(budget.failure).toMatchObject({ code: reason === "deadline" ? codes.timeout : codes.limit });
    }
    restore();
  },
);
