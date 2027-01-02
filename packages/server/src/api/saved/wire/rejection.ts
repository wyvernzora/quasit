import type { Rejection as WireRejection } from "@quasit/api/internal";

import type { Rejection } from "../../../saved/activate/decide/rejection.js";

export const wireRejection = ({ code, kind, id, tool, automationId, change }: Rejection): WireRejection => ({
  code,
  ...(kind !== undefined && { kind }),
  ...(id !== undefined && { id }),
  ...(tool !== undefined && { tool }),
  ...(automationId !== undefined && { automationId }),
  ...(change !== undefined && { change }),
});
