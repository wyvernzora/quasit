import type { AgentSession } from "@earendil-works/pi-coding-agent";

import type { SessionRequests } from "../../provider/requests.js";
import type { Turn } from "../../driver/runtime.js";
import type { createUsage } from "../usage.js";
import type { Budget } from "../budget.js";
import type { createTools } from "../tools/loadout.js";

export interface TurnHooks {
  session: AgentSession;
  requests: SessionRequests;
  turn: Turn;
  budget: Budget;
  loadout: ReturnType<typeof createTools>;
  instructions: string;
}

export interface Listeners extends TurnHooks {
  usage: ReturnType<typeof createUsage>;
  observer: ReturnType<SessionRequests["observe"]>;
}

export function isActive({ turn, budget }: Listeners) {
  return !turn.signal.aborted && !budget.failure;
}
