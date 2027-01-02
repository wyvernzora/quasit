import type { Context, Hono } from "hono";

import type { ModelProvider as WireProvider, ModelProviders, SignInCode } from "@quasit/api/internal";
import type { ModelProvider } from "@quasit/driver-inference";

import type { Asking } from "../guard.js";

import { allowed, answer, refuse } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { bodyOf, pathOf } from "./request.js";
import type { SavedServices } from "./services.js";

type Offered = Required<ModelProvider>;

async function wireProvider({ id: providerId, name, signIn }: ModelProvider): Promise<WireProvider> {
  if (!signIn) {
    return { providerId, name, state: "not_offered" };
  }
  const { state, attempt } = await signIn.status();
  const { outcome = "under_way", ...end } = attempt ?? {};
  return {
    ...{ providerId, name, state },
    ...(attempt && { attempt: { state: outcome, ...end } }),
  };
}

async function listProviders(services: SavedServices): Promise<ModelProviders> {
  return { providers: await Promise.all(services.providers.map(wireProvider)) };
}

/** Names the provider and nobody who signs in, and quotes nothing of what the provider said. */
function begin({ log }: SavedServices, { id: provider, signIn }: Offered): Promise<SignInCode> {
  return signIn.begin(outcome => {
    log(
      outcome === "signed_in"
        ? { level: "info", msg: "signed in", provider }
        : { level: "info", msg: "sign-in ended", provider, reason: outcome },
    );
  });
}

async function stop(_: SavedServices, provider: Offered) {
  await provider.signIn.stop();
  return wireProvider(provider);
}

async function signOut({ log }: SavedServices, provider: Offered) {
  await provider.signIn.signOut();
  log({ level: "info", msg: "signed out", provider: provider.id });
  return wireProvider(provider);
}

/** What each operation on one provider does, by the end of its path. */
const commands = [
  ["sign-in", begin, pathOf("beginSignIn")],
  ["sign-in/stop", stop, pathOf("stopSignIn")],
  ["sign-out", signOut, pathOf("signOut")],
] as const;

type Command = (typeof commands)[number];

const emptyBody = bodyOf("EmptyRequest");

async function carryOut(c: Context, services: SavedServices, [, carry, pathParameters]: Command) {
  const { providerId } = pathParameters(c) as { readonly providerId: string };
  await emptyBody(services.reader, c);
  const provider = services.providers.find(({ id }) => id === providerId);
  if (!provider?.signIn) {
    return refuse(c, failures.unknown);
  }
  const { id, name, signIn } = provider;
  return answer(c, await inTime<object>(undefined, () => carry(services, { id, name, signIn })));
}

export function providerRoutes(app: Hono<Asking>, services: SavedServices): [string, string][] {
  const path = "/v2/providers";
  const mayOperate = allowed(services, services.operating.mayOperate);
  app.get(path, mayOperate, async c => answer(c, await inTime(c.req.raw.signal, () => listProviders(services))));
  const carried = commands.map((command): [string, string] => {
    const commandPath = `${path}/:providerId/${command[0]}`;
    app.post(commandPath, mayOperate, c => carryOut(c, services, command));
    return [commandPath, "POST"];
  });
  return [[path, "GET, HEAD"], ...carried];
}
