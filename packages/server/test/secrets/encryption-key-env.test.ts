import { expect, test } from "vitest";

import { serveProcess } from "../serve/process.js";
import { fakeKey } from "../support/fake-key.js";
import { ownDatabase } from "../support/server/saved.js";

/**
 * Loaded before the server, it says on SIGUSR2 whether the variable reached the process, and whether the process still
 * holds it.
 */
const probe = `const held = () => Object.hasOwn(process.env, "QUASIT_ENCRYPTION_KEY");
const before = held();
process.on("SIGUSR2", () => console.log(JSON.stringify({ msg: "probed", before, after: held() })));
`;

test("the executable takes the key out of its environment before it starts serving", async () => {
  const { url } = await ownDatabase();
  const env = { DATABASE_URL: url, QUASIT_ENCRYPTION_KEY: fakeKey(1).toString("base64") };
  const preload = ["--import", "data:text/javascript," + encodeURIComponent(probe)];
  const { child, next, output } = serveProcess(env, [], preload);
  await next("ready", 30_000);
  child.kill("SIGUSR2");
  expect(await next("probed")).toEqual({ msg: "probed", before: true, after: false });
  expect(output.stdout).not.toContain(env.QUASIT_ENCRYPTION_KEY);
}, 60_000);
