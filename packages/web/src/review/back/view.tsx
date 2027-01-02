import { usePoll } from "../../reads/hooks.js";
import { momentText } from "../../version/words.js";
import { ReviewScreen } from "../screen.js";

import { type EarlierVersion, readEarlier } from "./earlier.js";
import { BeforeGoingBack, liveAlready, WentBack } from "./notes.js";

interface Props {
  readonly activationId: string;
  /** The task from whose history somebody came, if the address has it. */
  readonly taskId?: string | undefined;
}

/** The review of going back, `#go-back/<activationId>`: what that would change of what is live. */
export function GoBackReview({ activationId, taskId }: Props) {
  const { data, error } = usePoll(() => readEarlier(activationId), 0, true, activationId);
  const earlier = data ? "version " + data.version : "an earlier version";
  return (
    <ReviewScreen
      targetId={activationId}
      title={"Go back to " + earlier}
      earlier={earlier}
      sub={() => (data ? <Since version={data} /> : error !== undefined && "Its number could not be read: " + error)}
      intro={rows => <BeforeGoingBack {...{ rows, taskId }} />}
      nothing={liveAlready}
      wentBack={<WentBack earlier={earlier} />}
    />
  );
}

/** When it became live and what was said with it, cut to a line. */
const Since = ({ version: { activatedAt, message } }: { readonly version: EarlierVersion }) => (
  <span className="block truncate">
    Became live {momentText(activatedAt, Date.now())}
    {message !== undefined && message !== "" && " · " + message}
  </span>
);
