import type { JSValueHandle, QuickJS } from "quickjs-wasi";

import { createEncoder } from "../encode.js";
import { maxBytes, type Job } from "../messages.js";

// Build the context in the guest realm before evaluating any supplied code.
// The only native callback stays private to the generated tool closures.
export function bootstrap(vm: QuickJS, job: Job, call: JSValueHandle) {
  using init = vm.evalCode(
    `
    (call, input, names) => {
      delete Math.random;
      delete Promise.race;
      delete Promise.any;
      delete globalThis.Proxy;
      const encode = (${createEncoder.toString()})(${String(maxBytes)});
      const parse = JSON.parse;
      const tools = Object.create(null);
      const aliases = parse(names);
      for (let i = 0; i < aliases.length; i++) {
        tools[aliases[i]] = async args => parse(await call(i, encode(args)));
      }
      const context = Object.freeze({ tools: Object.freeze(tools) });
      const data = parse(input);
      return async main => encode(await main(data, context));
    }
  `,
    "bootstrap.js",
  );
  using input = vm.newString(job.input);
  using names = vm.newString(job.names);
  return vm.callFunction(init, vm.undefined, call, input, names);
}
