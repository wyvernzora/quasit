import { useId } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Panel, PanelTitle } from "../../controls/panel.js";
import { count } from "../../runs/metrics.js";

import { Facts } from "./facts.js";

/** What a test would let one model be asked, all of it as the server states it. */
export interface ModelRequestOffer {
  readonly snapshotId: string;
  readonly provider: string;
  readonly model: string;
  readonly maxRequests: number;
  readonly maxTokens: number;
  /** `soft` stops only the requests after the one that reaches `maxTokens`. */
  readonly tokenCeiling: "soft" | "hard";
  /** Absent when it is unknown, which is not zero. */
  readonly cost?: string;
}

interface Props {
  readonly offer: ModelRequestOffer;
  readonly onAllow: (offer: ModelRequestOffer) => void;
  readonly onCancel: () => void;
}

/** The question before a test asks a real model: which one, how much of it, and what is known of the cost. */
export function ModelConsent({ offer, onAllow, onCancel }: Props) {
  const id = useId();
  return (
    <Panel role="group" aria-labelledby={id}>
      <PanelTitle id={id}>Let this test ask a model?</PanelTitle>
      <Facts rows={offerRows(offer)} />
      <div className="flex gap-2">
        <ConsoleButton
          look="risk"
          onClick={() => {
            onAllow(offer);
          }}
        >
          Allow model requests
        </ConsoleButton>
        <ConsoleButton onClick={onCancel}>Cancel</ConsoleButton>
      </div>
    </Panel>
  );
}

const offerRows = ({ snapshotId, provider, model, maxRequests, maxTokens, tokenCeiling, cost }: ModelRequestOffer) =>
  [
    ["Revision", snapshotId],
    ["Model", `${model}, of ${provider}`],
    ["Requests", `At most ${count(maxRequests)}`],
    [
      "Tokens",
      tokenCeiling === "hard"
        ? `At most ${count(maxTokens)}`
        : `${count(maxTokens)}, which requests under way can exceed`,
    ],
    ["Cost", cost ?? "Unknown, which does not mean free"],
  ] as const;
