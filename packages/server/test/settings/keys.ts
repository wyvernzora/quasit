/** Text that stands for a secret pasted as an object key, which no refusal may quote. */
export const pasted = "sk_live_51HxQqmKdD2Ta5ehUuhf7NpR4";

const workflow = (extra: Record<string, unknown> = {}) => ({
  name: "tickets-quick",
  task: "support/sweep-tickets",
  trigger: { source: "schedule", every: 60 },
  enabled: true,
  ...extra,
});
const http = (extra: Record<string, unknown> = {}) => ({
  "tickets-api": { driver: "http", baseUrl: "https://tickets.internal.example", ...extra },
});

/** The refusal of `rule` at `path` from a document's root, for a document kept at `base`. */
export const refusal = (rule: string, path: string, base = "") =>
  rule + " " + (base ? base + path.replace(/^\/$/, "") : path);

/** For each kind of object in a settings document, a document that puts `pasted` there as a key, and its refusal. */
export const pastedKeys: [string, Record<string, unknown>, string, string][] = [
  ["the document", { [pasted]: 1 }, "Unknown field in", "/"],
  ["a workflow", { workflows: [workflow({ [pasted]: 1 })] }, "Unknown field in", "/workflows/0"],
  [
    "a trigger",
    { workflows: [workflow({ trigger: { source: "schedule", [pasted]: 1 } })] },
    "Unknown field in",
    "/workflows/0/trigger",
  ],
  ["an HTTP connection", { connections: http({ [pasted]: 1 }) }, "Unknown field in", "/connections/tickets-api"],
  [
    "an MCP connection",
    { connections: { policy: { driver: "mcp", url: "https://policy.internal.example/mcp", [pasted]: 1 } } },
    "Unknown field in",
    "/connections/policy",
  ],
  [
    "a connection's auth",
    { connections: http({ auth: { header: "Authorization", secret: "tickets-token", [pasted]: 1 } }) },
    "Unknown field in",
    "/connections/tickets-api/auth",
  ],
  [
    "the connections, as a name",
    { connections: { [pasted + "."]: { driver: "http", baseUrl: "https://tickets.internal.example" } } },
    "Invalid connection name at",
    "/connections",
  ],
  ["the server settings", { server: { [pasted]: 1 } }, "Unknown field in", "/server"],
  ["the server limits", { server: { limits: { [pasted]: 1 } } }, "Unknown field in", "/server/limits"],
];
