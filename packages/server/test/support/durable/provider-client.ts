import { requestSender, type Sender } from "@quasit/connections";
import { createInferenceDriver } from "@quasit/driver-inference";

/** Pi's own driver, which finds no credential but this key for Anthropic. */
export function keyedInference(key: string | undefined) {
  for (const name of Object.keys(process.env).filter(name => name.startsWith("ANTHROPIC_"))) {
    Reflect.deleteProperty(process.env, name);
  }
  if (key !== undefined) {
    process.env.ANTHROPIC_API_KEY = key;
  }
  return createInferenceDriver({});
}

/** Sends as the server does, but to this origin. */
export function sendingTo(origin: string): Sender {
  const sender = requestSender();
  return { ...sender, send: ({ pathname }, ...given) => sender.send(new URL(pathname, origin), ...given) };
}
