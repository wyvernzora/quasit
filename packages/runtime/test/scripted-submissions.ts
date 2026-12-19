import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

import { SUBMIT, type JsonObject } from "@quasit/protocol";

import { config, setup } from "./fixture.js";

type Batch = { name: string; args: JsonObject }[];

/** Exercise adapters through the worker without exposing Pi types or making provider requests. */
export async function scriptedSubmissions(token: string, responses: (string | JsonObject | Batch)[]) {
  const { server, client, provider } = await setup({ token });
  client.close();
  provider.setResponses(
    responses.map(value => {
      if (Array.isArray(value))
        return fauxAssistantMessage(value.map(({ name, args }) => fauxToolCall(name, structuredClone(args))));
      return fauxAssistantMessage(typeof value === "string" ? value : fauxToolCall(SUBMIT, structuredClone(value)));
    }),
  );
  return { ...config, port: server.port, stats: server.stats, calls: () => provider.state.callCount };
}
