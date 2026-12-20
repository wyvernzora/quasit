import { execFileSync } from "node:child_process";

import { expect, test } from "vitest";

test("invalid signals reject without starting workers, leaving timers or crashing the caller", () => {
  // A leaked watchdog rejects after runSandbox has already rejected. Let Node
  // drain the subprocess naturally so an unhandled rejection fails this test.
  const script = `
    import { createHook } from "node:async_hooks";
    import { runSandbox } from "@quasit/driver-typescript";

    const resources = [];
    createHook({ init(_, type) {
      if (type === "WORKER" || type === "Timeout") resources.push(type);
    }}).enable();
    const broken = new AbortController().signal;
    broken.addEventListener = () => { throw new Error("registration failed"); };
    for (const signal of [{}, broken]) {
      try {
        await runSandbox({ source: "export default () => 42", input: {}, signal, limits: { timeoutMs: 20 } });
      } catch (error) {
        console.log(error.code ?? error.message);
      }
    }
    console.log(JSON.stringify(resources));
  `;
  const result = execFileSync(
    process.execPath,
    ["--unhandled-rejections=strict", "--input-type=module", "-e", script],
    {
      cwd: import.meta.dirname,
      encoding: "utf8",
      timeout: 3000,
    },
  );
  expect(result.trim().split("\n")).toEqual(["invalid", "registration failed", "[]"]);
});
