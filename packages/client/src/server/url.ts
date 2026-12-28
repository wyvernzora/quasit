/** The API listens on 127.0.0.1 only, so these are the only hosts a request may go to. */
const loopbackNames = new Set(["localhost", "127.0.0.1"]);

/** The URL of a server, when it is `http:` on a loopback host with no user or password, or undefined otherwise. */
export function serverUrl(text: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  const plain = url.protocol === "http:" && !url.username && !url.password;
  return plain && loopbackNames.has(url.hostname) ? url : undefined;
}
