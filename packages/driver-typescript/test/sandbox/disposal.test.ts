import { execFileSync } from "node:child_process";

import { test } from "vitest";

test("each outcome destroys its worker before the next invocation", () => {
  execFileSync(process.execPath, ["--unhandled-rejections=strict", "observe-workers.mjs"], {
    cwd: import.meta.dirname,
    timeout: 6000,
    stdio: "pipe",
  });
}, 8000);
