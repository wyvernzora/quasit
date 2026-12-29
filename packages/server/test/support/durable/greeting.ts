import { DBOS } from "@dbos-inc/dbos-sdk";

import { localChange } from "../../../dist/durable/local-change.js";

/** A workflow of two steps: one makes a greeting, the other stores it in Quasit's key-value table. */
export const greeting = DBOS.registerWorkflow(
  async (name: string) => {
    const text = await DBOS.runStep(() => Promise.resolve(`hello ${name}`), { name: "greet" });
    const insert = "INSERT INTO quasit_kv (namespace, key, value) VALUES ('greeting', $1, $2)";
    return localChange("store", async db => {
      await db.query(insert, [DBOS.workflowID, JSON.stringify(text)]);
      return text;
    });
  },
  { name: "greeting" },
);
