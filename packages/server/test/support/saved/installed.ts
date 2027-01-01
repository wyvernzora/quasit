import { onTestFinished } from "vitest";

import type { ConnectionDriver, Secrets } from "@quasit/connections";

import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { installLive, type LiveInstallation } from "../../../src/saved/install/live.js";
import { sealedSecretStore } from "../../../src/sealing/secret-store.js";
import { connectionDrivers } from "../../../src/server/drivers.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { postgresSecretStore } from "../../../src/store/secrets/store.js";
import type { decisions } from "../durable/decisions.js";

import {
  completed,
  madeBy,
  mail,
  type OperatingWorkspace,
  operatingWorkspace,
  secretKey,
  token,
} from "./operations.js";

/** One connection that was built. */
interface Counted {
  readonly id: string;
  /** What it was built with, or nothing without a credential. */
  readonly credential: string | undefined;
  sent: number;
  closes: number;
}

/**
 * Until the test finishes, HTTP connections are built as they are but send nothing: a listing of the tools stands for a
 * request, and is answered as `present` says. Those that only check the shape of an entry are not counted.
 */
function countedTransport() {
  const { http } = connectionDrivers;
  if (!http) {
    throw new Error("There is no HTTP driver");
  }
  const built: Counted[] = [];
  const present = {
    refused: undefined as string | undefined,
    onBuild: () => undefined as unknown,
    answer: Promise.resolve() as Promise<unknown>,
  };
  const counted: ConnectionDriver = (id, entry, secrets, path) => {
    if (id === present.refused) {
      throw new Error(`No such address: ${JSON.stringify(entry)}`);
    }
    let credential: string | undefined;
    const noting: Secrets = name => {
      const found = secrets(name);
      credential = typeof found === "string" ? undefined : found.value;
      return found;
    };
    const { source } = http(id, entry, noting, path);
    const one: Counted = { id, credential, sent: 0, closes: 0 };
    built.push(one);
    present.onBuild();
    const list = async () => {
      one.sent += 1;
      await present.answer;
      return [];
    };
    const close = () => {
      one.closes += 1;
      return Promise.resolve();
    };
    return { source: { ...source, list }, close };
  };
  const isShapeOnly = (secrets: Secrets) => typeof secrets("never-set") !== "string";
  const driver: ConnectionDriver = (...given) => (isShapeOnly(given[2]) ? http : counted)(...given);
  Object.assign(connectionDrivers, { http: driver });
  onTestFinished(() => {
    Object.assign(connectionDrivers, { http });
  });
  /** What was built for a connection, the first first. */
  const of = (id: string) =>
    built.filter(one => one.id === id).map(({ credential, sent, closes }) => ({ credential, sent, closes }));
  return { present, of };
}

/** Prepare one request on a connection. Answers nothing where it is shut. */
export function request(installation: LiveInstallation, id: string) {
  const work = installation.prepare([gateIds.connection(id)]);
  const source = work?.sources[0];
  return (
    work &&
    source && {
      ...work,
      /** Answers nothing where it may not be sent. */
      send: () => work.start(() => source.list(new AbortController().signal))?.value,
    }
  );
}

export const isReady = (installation: LiveInstallation, gate: string) => {
  const work = installation.prepare([gate]);
  work?.release();
  return work !== undefined;
};

/** Install what is live as the server does that holds the lock of these stores. */
export async function installOn({ operating }: OperatingWorkspace, { decide }: Pick<typeof operating, "decide">) {
  const secretsOf = (session: Queryable) => sealedSecretStore(postgresSecretStore(session), secretKey);
  const installation = await installLive({ ...operating, decide, secretsOf });
  onTestFinished(() => installation.close());
  return installation;
}

/** An installation whose live settings have a connection with a credential and a neighbour without one. */
export async function installedWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const transport = countedTransport();
  const workspace = await operatingWorkspace(url, opening);
  const { result } = completed(await workspace.change([mail, { ...mail, name: "open", auth: null }, token]));
  const [mailId = "", openId = ""] = madeBy(result);
  const installation = await installOn(workspace, workspace.operating);
  return { ...workspace, transport, mailId, openId, installation };
}
