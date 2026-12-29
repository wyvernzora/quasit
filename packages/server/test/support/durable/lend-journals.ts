import { registerHooks } from "node:module";

const lending = new URL("./lent-journals.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "@quasit/core" && context.parentURL?.endsWith("/server/dist/durable/evaluation.js")
      ? { url: lending, shortCircuit: true }
      : next(specifier, context),
});
