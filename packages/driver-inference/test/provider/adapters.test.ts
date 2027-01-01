import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";

it("knows of each of Pi's adapters whether it sends by the transport of a host", async () => {
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null });
  const models = runtime.getModels();
  // Look at a new one's source before it goes here: it has to send all that it sends by `options.fetch`.
  expect([...new Set(models.map(({ api }) => api))].sort()).toEqual([
    "anthropic-messages",
    "azure-openai-responses",
    "bedrock-converse-stream",
    "google-generative-ai",
    "google-interactions",
    "google-vertex",
    "mistral-conversations",
    "openai-codex-responses",
    "openai-completions",
    "openai-responses",
    "pi-messages",
  ]);
  // It alone sends by a client of its own. A host tells it by the provider.
  const bedrock = models.filter(({ api }) => api === "bedrock-converse-stream");
  const amazon = models.filter(({ provider }) => provider === "amazon-bedrock");
  expect(new Set(bedrock.map(({ provider }) => provider))).toEqual(new Set(["amazon-bedrock"]));
  expect(amazon).toHaveLength(bedrock.length);
});
