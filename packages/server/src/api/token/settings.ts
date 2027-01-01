import { codes, QuasitError } from "@quasit/core";

const names = { url: "QUASIT_JWT_JWKS_URL", issuer: "QUASIT_JWT_ISSUER", audience: "QUASIT_JWT_AUDIENCE" } as const;

/** What the tokens of the proxy in front of the server are checked with. */
export interface TokenSettings {
  /** Where the proxy has its public keys, as a JSON Web Key Set. */
  readonly keysUrl: URL;
  readonly issuer: string;
  readonly audience: string;
}

/** Without encryption only within this machine, since whoever changes the keys on the way can be anybody. */
function isTrusted({ protocol, hostname }: URL) {
  return protocol === "https:" || (protocol === "http:" && ["127.0.0.1", "[::1]"].includes(hostname));
}

/** Nothing when none of the three variables is set. Otherwise each has to be, so that no part of the check is left out. */
export function tokenSettings(env: Readonly<Record<string, string | undefined>>): TokenSettings | undefined {
  if (Object.values(names).every(name => env[name] === undefined)) {
    return undefined;
  }
  const required = (name: string) => {
    const value = env[name];
    if (!value || /^\s|\s$/.test(value)) {
      const all = Object.values(names).join(", ");
      throw new QuasitError(codes.invalid, `Set ${name}, with no white space around it, or none of ${all}`);
    }
    return value;
  };
  const keysUrl = URL.parse(required(names.url));
  // `fetch` refuses a URL with a user name or a password, so the keys could never be read.
  if (!keysUrl || !isTrusted(keysUrl) || keysUrl.username || keysUrl.password) {
    const allowed = "an https URL, or http to 127.0.0.1 or [::1], without a user name or a password";
    throw new QuasitError(codes.invalid, `${names.url} must be ${allowed}`);
  }
  return { keysUrl, issuer: required(names.issuer), audience: required(names.audience) };
}
