import { DBOS } from "@dbos-inc/dbos-sdk";
import { runTransaction } from "@dbos-inc/dbos-sdk/datasource";
import { NodePostgresDataSource } from "@dbos-inc/node-pg-datasource";

/** The name the data source of Quasit's tables is registered under. */
export const applicationData = "quasit";

/** A workflow of two steps: one makes a greeting, the other stores it in Quasit's key-value table. */
export const greeting = DBOS.registerWorkflow(
  async (name: string) => {
    const text = await DBOS.runStep(() => Promise.resolve(`hello ${name}`), { name: "greet" });
    const insert = "INSERT INTO quasit_kv (namespace, key, value) VALUES ('greeting', $1, $2)";
    const store = async () => {
      await NodePostgresDataSource.client.query(insert, [DBOS.workflowID, JSON.stringify(text)]);
    };
    await runTransaction(store, "store", { dsName: applicationData });
    return text;
  },
  { name: "greeting" },
);
