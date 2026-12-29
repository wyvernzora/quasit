import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { execPath } from "node:process";

import { test } from "vitest";

test("the case rule loads by itself, importing no node: module and no package, as a browser must load it", () => {
  const program = `
    import { registerHooks } from "node:module";
    import assert from "node:assert/strict";
    const entry = "@quasit/catalog/case";
    registerHooks({
      resolve(name, context, next) {
        if (name !== entry && !name.startsWith("./") && !name.startsWith("../"))
          throw new Error("Unexpected import of " + name);
        return next(name, context);
      }
    });
    const { parseCase } = await import(entry);
    assert.deepEqual(parseCase("{"), { fault: "Expected JSON" });
  `;
  // Run in the package's own directory, where it resolves its own name.
  const cwd = resolve(import.meta.dirname, "../..");
  execFileSync(execPath, ["--input-type=module", "-e", program], { cwd });
});
