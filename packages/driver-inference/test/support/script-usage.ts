import { lazyStream, type Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

/** Replace the faux provider's automatic estimates at the stream boundary, in request order. */
export function scriptUsage(pi: ModelRuntime, ...reports: (Partial<Usage> | undefined)[]) {
  const stream = pi.streamSimple.bind(pi);
  pi.streamSimple = (model, context, options) => {
    const report = reports.shift();
    const source = stream(model, context, options);
    async function* events() {
      for await (const event of source) {
        if (event.type === "done" || event.type === "error") {
          const message = event.type === "done" ? event.message : event.error;
          // Exercise missing fields that Pi's static type marks as required.
          if (report) {
            Reflect.set(message, "usage", { cost: message.usage.cost, ...report });
          }
        }
        yield event;
      }
    }
    return lazyStream(model, () => Promise.resolve(events()), undefined, options?.signal);
  };
}
