import { checkText } from "../check.js";
import { connectionState } from "../state.js";
import type { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";

const clock = { hour: "2-digit", minute: "2-digit" } as const;

/** What a check needs: the reads to refresh, the settings read before, and the toast to say what came of it. */
export interface CheckRequest {
  readonly reads: ConnectionReads;
  readonly answer: SettingsStore["state"]["answer"];
  readonly name: string;
  readonly secret: string | undefined;
  readonly say: ReturnType<typeof useSay>;
}

/** Read everything again and toast whether the connection `name` works now. */
export function checkConnection({ reads, answer, name, secret, say }: CheckRequest) {
  void reads.refresh().then(all => {
    const { settings: read, contracts: listing } = all;
    const problems = read && "answer" in read ? read.answer.problems : (answer?.problems ?? []);
    const now = connectionState(name, problems, "data" in listing ? listing.data : undefined, false);
    const time = new Date().toLocaleTimeString("en-GB", clock);
    say(checkText({ time, name, state: now, secret }, all), "info");
  });
}
