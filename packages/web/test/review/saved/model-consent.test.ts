import { expect, it } from "vitest";

import { ModelConsent, type ModelRequestOffer } from "../../../src/review/saved/model-consent.js";
import { markup, textOf } from "../../support/markup.js";

const offer: ModelRequestOffer = {
  snapshotId: "d41",
  ...{ provider: "fake-provider", model: "fake-model" },
  ...{ maxRequests: 4, maxTokens: 20_000, tokenCeiling: "soft" },
};

const consentText = (more: Partial<ModelRequestOffer> = {}) =>
  textOf(markup(ModelConsent, { offer: { ...offer, ...more }, onAllow: () => undefined, onCancel: () => undefined }));

it("states the model, its allowances and the cost before it asks for consent", () => {
  expect(consentText()).toContain(
    "Revision d41 Model fake-model, of fake-provider Requests At most 4 Tokens 20,000, which requests under way can exceed " +
      "Cost Unknown, which does not mean free Allow model requests",
  );
  expect(consentText({ tokenCeiling: "hard", cost: "At most 0.12 USD" })).toContain(
    "Tokens At most 20,000 Cost At most 0.12 USD Allow model requests",
  );
});
