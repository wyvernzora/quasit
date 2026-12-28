import { setTimeout as sleep } from "node:timers/promises";

/** One response of the health port, read to the end. */
export async function scrape(port: number, method = "GET", path = "/metrics") {
  const response = await fetch(`http://127.0.0.1:${String(port)}${path}`, { method });
  const headers: Record<string, string> = Object.fromEntries(response.headers);
  return { status: response.status, headers, text: await response.text() };
}

/**
 * The samples of an exposition by `name{labels}`, with the labels sorted by name so that a key does not depend on the
 * order the library writes them in.
 */
export function samples(text: string) {
  const found = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = /^([a-z_]+)(?:\{(.*)\})? (\S+)$/.exec(line);
    if (!match) {
      continue;
    }
    const [, name = "", labels = "", value = ""] = match;
    const sorted = labels ? labels.split(",").sort().join(",") : "";
    found.set(sorted ? `${name}{${sorted}}` : name, Number(value));
  }
  return found;
}

/** The value of one sample, given its labels in any order, or undefined when the exposition has none. */
export function sample(text: string, name: string, labels: Record<string, string> = {}) {
  const sorted = Object.entries(labels)
    .map(([key, value]) => `${key}="${value}"`)
    .sort()
    .join(",");
  return samples(text).get(sorted ? `${name}{${sorted}}` : name);
}

/** Every value that the label takes in the exposition's samples of metrics whose names start with `prefix`. */
export function labelValues(text: string, prefix: string, label: string) {
  const values = new Set<string>();
  for (const key of samples(text).keys()) {
    if (!key.startsWith(prefix)) {
      continue;
    }
    const value = new RegExp(`[{,]${label}="([^"]*)"`).exec(key)?.[1];
    if (value !== undefined) {
      values.add(value);
    }
  }
  return values;
}

/** Scrape until `ready` holds for the exposition, or fail after three seconds with the last one. */
export async function scrapeUntil(port: number, ready: (text: string) => boolean) {
  let text = "";
  for (const deadline = Date.now() + 3000; Date.now() < deadline;) {
    text = (await scrape(port)).text;
    if (ready(text)) {
      return text;
    }
    await sleep(10);
  }
  throw new Error("The exposition never matched:\n" + text);
}
