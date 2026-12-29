import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, it } from "vitest";

/** `pg` throws for this port before it listens to its socket, so no connection is ever attempted. */
const url = "postgres://quasit@127.0.0.1/quasit?port=90000";

const built = new URL("../../../dist/store/open/postgres.js", import.meta.url).href;

/** Open in a process of its own, which reports how the open settled and what it left behind, then exits by itself. */
async function openAlone(options: object) {
  const program = `import { openPostgres } from ${JSON.stringify(built)};
    const started = performance.now();
    const outcome = await openPostgres(${JSON.stringify(url)}, ${JSON.stringify(options)}).then(
      () => "opened",
      error => error.message,
    );
    const left = process.getActiveResourcesInfo().filter(kind => kind === "Timeout" || kind.startsWith("TCP"));
    console.log(JSON.stringify({ outcome, ms: performance.now() - started, left }));`;
  const run = promisify(execFile)(process.execPath, ["--input-type=module", "-e", program], { encoding: "utf8" });
  const { stdout } = await run.catch((error: unknown) => {
    const { code, stdout, stderr } = error as { code: unknown; stdout: string; stderr: string };
    throw new Error(`The process exited with ${String(code)}: ${stdout}${stderr}`);
  });
  return JSON.parse(stdout) as { outcome: string; ms: number; left: string[] };
}

it.each([
  ["the default options", {}],
  ["a connection timeout shorter than the end timeout", { connectionTimeoutMs: 300 }],
])(
  "a URL that pg refuses before connecting fails the open with %s, in its end timeout, leaving nothing open",
  async (_, options) => {
    const { outcome, ms, left } = await openAlone(options);
    expect(outcome).toBe("Could not open the database");
    // One second to end the connections, with room for a loaded machine.
    expect(ms).toBeLessThan(3_000);
    expect(left).toEqual([]);
  },
  15_000,
);
