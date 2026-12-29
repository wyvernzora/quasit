const variable = "QUASIT_TEST_DATABASE_URL";

/**
 * The admin URL of the Postgres server for tests, from QUASIT_TEST_DATABASE_URL. It always names host, port, user and
 * database, because the driver would take one that is missing from a PG* variable.
 */
export function testDatabaseUrl() {
  const text = process.env[variable];
  if (!text) {
    throw new Error(`Set ${variable} to an admin URL of a Postgres server`);
  }
  const url = checkedUrl(text);
  url.port ||= "5432";
  return url.toString();
}

/** The errors never quote the URL, which holds a password. */
function checkedUrl(text: string) {
  if (!/^postgres(ql)?:\/\//.test(text)) {
    throw new Error(`${variable} must start with postgres:// or postgresql://`);
  }
  // `URL` does not parse credentials without a host.
  const url = URL.parse(text);
  // Nor a port over 65535, and it says nothing of the reason.
  const port = url ? url.port : /^[^/]+\/\/[^/?#]*:(\d+)(?:[/?#]|$)/.exec(text)?.[1];
  if (port && (Number(port) < 1 || Number(port) > 65_535)) {
    throw new Error(`${variable} must have a port from 1 to 65535`);
  }
  if (!url?.hostname) {
    throw new Error(`${variable} must be a URL that names a host`);
  }
  if (!url.username) {
    throw new Error(`${variable} must name a user`);
  }
  if (url.pathname.length < 2) {
    throw new Error(`${variable} must name a database`);
  }
  if (text.includes("?")) {
    throw new Error(`${variable} must have no query`);
  }
  return url;
}
