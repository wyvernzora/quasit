import type { ICredentialDataDecryptedObject } from "n8n-workflow";

import type { ConnectionOptions } from "@quasit/client";

/** Convert decrypted n8n fields to SDK options without changing the bearer secret. */
export function connectionOptions(data: ICredentialDataDecryptedObject | undefined): ConnectionOptions {
  const { host, port: rawPort, token, tls, ca = "", servername = "" } = data ?? {};
  if (typeof host !== "string" || !host.trim()) throw new Error("Enter a Quasit host.");
  // Credential expressions can return a decimal string even for a number field.
  const port = typeof rawPort === "string" && /^\d+$/.test(rawPort.trim()) ? Number(rawPort) : rawPort;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Enter a port from 1 to 65535.");
  if (typeof token !== "string" || !token.trim()) throw new Error("Enter the Quasit bearer token.");
  const endpoint = { host: host.trim(), port, token };
  if (tls === false) return endpoint;
  if (tls !== true || typeof ca !== "string" || typeof servername !== "string")
    throw new Error("Check the Quasit TLS settings.");
  return {
    ...endpoint,
    tls: {
      ...(ca.trim() && { ca: ca.trim() }),
      ...(servername.trim() && { servername: servername.trim() }),
    },
  };
}
