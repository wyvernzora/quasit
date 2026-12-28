import { compileContract, type HostTool, sourceTools, type ToolSource } from "@quasit/core";

/** How long one connection has to list its tools for `GET /contracts` before it is named unreachable. */
export const listTimeoutMs = 5000;

/**
 * The tools a source lists within `timeoutMs` as a run registers them, or undefined when it fails, does not answer in
 * time, is stopped by `signal` or lists what a run refuses as a whole. Its error is dropped, because it can carry a URL or a credential.
 */
export async function listed(source: ToolSource, timeoutMs: number, signal?: AbortSignal) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>(resolve => {
    // Settled before the abort, so a source that answers from its abort listener is still late.
    const give = () => {
      resolve(undefined);
      controller.abort();
    };
    timer = setTimeout(give, timeoutMs);
    signal?.addEventListener("abort", give, { once: true });
    if (signal?.aborted) {
      give();
    }
  });
  try {
    const tools = await Promise.race([source.list(controller.signal), late]);
    return tools && Array.from(sourceTools(source.name, tools).values());
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether a run that binds the tool can compile its contract. */
export function usable(tool: HostTool) {
  try {
    compileContract(tool);
    return true;
  } catch {
    return false;
  }
}
