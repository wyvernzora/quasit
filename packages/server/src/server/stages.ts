import { QuasitError } from "@quasit/core";

/** The stage that threw each start-up or shutdown failure, so the serve command can name it without quoting it. */
const stages = new WeakMap<object, string>();

/** Run one stage and remember its name for any failure it throws. The failure itself is rethrown unchanged. */
export async function stage<T>(name: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Object) {
      stages.set(error, name);
    }
    throw error;
  }
}

/** Print only messages this codebase wrote. Any other failure may quote foreign text, so name its stage instead. */
export function describe(error: unknown, fallback: string) {
  if (error instanceof QuasitError) {
    return error.message;
  }
  if (!(error instanceof Object)) {
    return fallback;
  }
  const code = "code" in error && typeof error.code === "string" && /^[A-Z][A-Z0-9_]*$/.test(error.code);
  return (stages.get(error) ?? fallback) + (code ? " (" + String(error.code) + ")" : "");
}
