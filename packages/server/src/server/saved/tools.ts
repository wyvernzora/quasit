import { codes, QuasitError } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import { storedTool } from "../../durable/admission/terms.js";
import { privateTools } from "../../engine/tools/private/state.js";
import type { ObjectId } from "../../saved/identity/ids.js";
import type { ServerTool } from "../../saved/start/start.js";

/** What saved tasks know each of the server's own tools by. It is stored with them, so never change or reuse one. */
const ids = {
  "lease/claim": "06dd1bae-2ac5-44cd-a840-ee35f65db65b",
  "lease/release": "958c5322-a6c1-47cb-88e1-06471be7386d",
  "kv/get": "71234698-118d-42cc-a230-9d1a6b00fd3b",
  "kv/set": "f454c2f1-c843-473f-b792-b9ad29063146",
  "kv/delete": "e79d2df1-92ba-47a9-809b-e474034cc61c",
  "kv/list": "5c9ebef2-1135-4311-95ca-00ffde7a0242",
} as const;

/** The server's own tools that a saved task can call. */
export const ownTools: readonly ServerTool[] = Object.entries(ids).map(([name, id]) => {
  const tool = privateTools.get(name);
  if (!tool) {
    throw new QuasitError(codes.internal, "The server has no such tool of its own");
  }
  return { id: id as ObjectId, tool };
});

/** Another one in every release that changes what one of them takes, gives or says of itself. */
export const ownToolsGeneration = digestOf(JSON.stringify(ownTools.map(({ id, tool }) => [id, storedTool(tool)])));
