import type { ApiDocument } from "@quasit/api";

/** Every name the document declares: each parameter's name and each key of a schema's `properties`. */
export function declaredNames(document: ApiDocument) {
  const names = new Set<string>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null) {
      return;
    }
    const { properties, name, in: place } = node as Record<string, unknown>;
    if (typeof properties === "object" && properties !== null) {
      for (const key of Object.keys(properties)) {
        names.add(key);
      }
    }
    if (typeof name === "string" && typeof place === "string") {
      names.add(name);
    }
    Object.values(node).forEach(visit);
  };
  visit(document);
  return names;
}
