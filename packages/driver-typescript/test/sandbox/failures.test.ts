import { setImmediate } from "node:timers/promises";

import { expect, test } from "vitest";

import { codes, QuasitError } from "@quasit/core";
import { runSandbox } from "@quasit/driver-typescript";

test("a caught rejection carries only a code, never the host error's text", async () => {
  const output = await runSandbox({
    source: `export default async (_, { tools }) => {
      const codes = [];
      for (const name of ["plain", "engine"]) {
        try { await tools[name]({}); } catch (e) {
          const own = [...Object.getOwnPropertyNames(e), ...Object.keys(e)].map(key => [key, String(e[key])]);
          codes.push(e.code, JSON.stringify([String(e), e.stack, own]));
        }
      }
      return codes;
    }`,
    input: {},
    tools: {
      plain() {
        throw new Error("secret-marker");
      },
      engine() {
        throw new QuasitError(codes.timeout, "secret-marker");
      },
    },
  });
  expect(JSON.stringify(output)).not.toContain("secret-marker");
  expect(output).toEqual([codes.tool, expect.any(String), codes.timeout, expect.any(String)]);
});

test("a host error's code is read once, so the guest never sees a second answer", async () => {
  const output = await runSandbox({
    source: `export default async (_, { tools }) => { try { await tools.t({}); } catch (e) { return e.code; } }`,
    input: {},
    tools: {
      t() {
        const error = new QuasitError(codes.timeout, "x");
        let reads = 0;
        Object.defineProperty(error, "code", { get: () => (reads++ ? "secret-marker" : codes.timeout) });
        throw error;
      },
    },
  });
  expect(output).toBe(codes.timeout);
});

test("an unobserved failure rejects with the error of the call that failed first", async () => {
  const early = new Error("early");
  const earlyFailed = Promise.withResolvers<undefined>();
  const lateFailed = Promise.withResolvers<undefined>();
  // `late` is called first but fails only after `early` has, and `gate` answers only after both. A failure's reply is
  // posted a few microtasks after its tool throws, so the turns of the event loop let it reach the worker first.
  const turns = async () => {
    for (let i = 0; i < 3; i++) {
      await setImmediate();
    }
  };
  const result = runSandbox({
    source: `export default async (_, { tools }) => {
      tools.late({});
      tools.early({});
      await tools.gate({});
      return true;
    }`,
    input: {},
    tools: {
      async late() {
        await earlyFailed.promise;
        await turns();
        lateFailed.resolve(undefined);
        throw new Error("late");
      },
      early() {
        earlyFailed.resolve(undefined);
        throw early;
      },
      async gate() {
        await lateFailed.promise;
        await turns();
        return null;
      },
    },
  });
  await expect(result).rejects.toBe(early);
});

test("a call that fails after the run's signal aborted never reaches the guest's catch", async () => {
  const controller = new AbortController();
  const result = runSandbox({
    source: `export default async (_, { tools }) => {
      try { await tools.stop({}); } catch { return "caught"; }
    }`,
    input: {},
    signal: controller.signal,
    tools: {
      stop() {
        controller.abort();
        throw new Error("stopped");
      },
    },
  });
  await expect(result).rejects.toMatchObject({ code: "cancelled" });
});

test("an unhandled rejection that is not a call failure still does not fail the task", async () => {
  const result = runSandbox({
    source: `export default async (_, { tools }) => {
      try { await tools.fail({}); } catch {}
      Promise.reject(new Error("own"));
      return true;
    }`,
    input: {},
    tools: {
      fail() {
        throw new Error("handled");
      },
    },
  });
  await expect(result).resolves.toBe(true);
});
