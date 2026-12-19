import type { ZodType } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

import { supportedStringChecks } from "./string-checks.js";
import { object } from "./json.js";

export function isZod(value: unknown): value is ZodType & { _def: Record<string, unknown> } {
  return object(value) && object(value._def) && "typeName" in value._def && typeof value.safeParse === "function";
}

export function segment(key: string) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

// Inspect before conversion. The converter can silently omit refinements, run default
// factories to determine optionality, or collapse unchecked unions to primitive types.
// n8n can load a separate copy of Zod, so don't rely on constructor identity.
export function convert(schema: ZodType, invalid: (path: string) => never) {
  function inspect(value: unknown, path: string, depth = 0): void {
    if (depth > 32 || !isZod(value)) return invalid(path);
    const def = value._def;
    if (def.coerce) return invalid(path);
    function visit(child: unknown, suffix = "") {
      inspect(child, path + suffix, depth + 1);
    }
    switch (def.typeName) {
      case "ZodObject": {
        if (typeof def.shape !== "function" || !isZod(def.catchall)) return invalid(path);
        const shape = (def.shape as () => unknown)();
        if (!object(shape) || Object.hasOwn(shape, "__proto__")) return invalid(path + "/properties");
        for (const [key, child] of Object.entries(shape)) visit(child, "/properties/" + segment(key));
        if (def.catchall._def.typeName !== "ZodNever") visit(def.catchall, "/additionalProperties");
        return;
      }
      case "ZodRecord":
        if (!isZod(def.keyType) || def.keyType._def.typeName !== "ZodString") return invalid(path);
        visit(def.keyType, "/propertyNames");
        visit(def.valueType, "/additionalProperties");
        return;
      case "ZodArray":
        if (def.exactLength && (def.minLength || def.maxLength)) return invalid(path);
        visit(def.type, "/items");
        return;
      case "ZodNullable":
      case "ZodOptional": {
        visit(def.innerType);
        return;
      }
      case "ZodUnion":
        if (!Array.isArray(def.options)) return invalid(path);
        for (const option of def.options) visit(option);
        return;
      case "ZodString":
      case "ZodNumber": {
        if (!Array.isArray(def.checks)) return invalid(path);
        const seen = new Set<string>();
        for (const check of def.checks) {
          if (!object(check) || typeof check.kind !== "string") return invalid(path);
          const kind = check.kind;
          if (!["int", "min", "max", "length", "finite", "regex"].includes(kind) || seen.has(kind))
            return invalid(path);
          seen.add(kind);
        }
        if (def.typeName === "ZodString" && !supportedStringChecks(def.checks)) return invalid(path);
        if (seen.has("length") && (seen.has("min") || seen.has("max"))) return invalid(path);
        return;
      }
      case "ZodLiteral":
        if (!["string", "number", "boolean"].includes(typeof def.value)) return invalid(path);
        return;
      case "ZodEnum":
      case "ZodBoolean":
      case "ZodNull":
      case "ZodAny":
      case "ZodUnknown":
        return;
      default:
        return invalid(path);
    }
  }
  inspect(schema, "");
  const result = zodToJsonSchema(schema, { $refStrategy: "none" });
  delete result.$schema;
  return result;
}
