import { execFileSync } from "node:child_process";
import { execPath } from "node:process";

import { test } from "vitest";

test("a standalone host can load the built core with only Ajv and its dependencies", () => {
  const program = `
    import { registerHooks } from "node:module";
    import assert from "node:assert/strict";
    registerHooks({
      resolve(name, context, next) {
        if (/^(?:@earendil-works\\/|@quasit\\/driver-inference|typescript|yaml|node:sqlite|node:fs)/.test(name))
          throw new Error("Unexpected core dependency " + name);
        return next(name, context);
      }
    });
    const { inMemoryCatalog, inMemoryRunStore, compileSchema } = await import("@quasit/core");
    assert.equal((await inMemoryCatalog([]).snapshot()).tasks.size, 0);
    assert.equal(await inMemoryRunStore().read("missing"), undefined);
    assert.ok(compileSchema({ type: "object" })({}));
  `;
  execFileSync(execPath, ["--input-type=module", "-e", program]);
});
