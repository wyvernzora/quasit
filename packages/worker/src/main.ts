import { readFileSync } from "node:fs";

import { createRuntime } from "@quasit/runtime";

import { listen } from "./index.js";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Set " + name);
  return value;
}

const { QUASIT_AUTH_PATH: authPath, QUASIT_HOST: host, QUASIT_TLS_CERT: cert, QUASIT_TLS_KEY: key } = process.env;
const { QUASIT_METRICS_PORT: metricsPort, QUASIT_METRICS_HOST: metricsHost } = process.env;
const token = required("QUASIT_TOKEN");
const runtime = await createRuntime({
  models: required("QUASIT_MODELS")
    .split(",")
    .map(id => id.trim()),
  ...(authPath && { authPath }),
});
const worker = await listen({
  runtime,
  token,
  host: host ?? "127.0.0.1",
  port: Number(process.env.QUASIT_PORT ?? 7421),
  ...(metricsPort !== undefined && {
    metrics: { port: Number(required("QUASIT_METRICS_PORT")), ...(metricsHost !== undefined && { host: metricsHost }) },
  }),
  id: process.env.QUASIT_WORKER ?? "general",
  ...(cert || key
    ? {
        tls: {
          cert: readFileSync(required("QUASIT_TLS_CERT")),
          key: readFileSync(required("QUASIT_TLS_KEY")),
        },
      }
    : {}),
});
console.info(
  "Quasit listening on port",
  worker.port,
  ...(worker.metricsPort ? ["metrics port", worker.metricsPort] : []),
);
const stats = setInterval(() => {
  console.info(JSON.stringify(worker.stats()));
}, 60000);

function stop() {
  clearInterval(stats);
  void worker.close().catch(() => {
    process.exitCode = 1;
  });
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
